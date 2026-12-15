// --- Saved secrets (logins) ------------------------------------------------------
//
// One small store for what must stay secret on this device (your saved
// Blackboard logins), by name ("login", "login:<site>|<username>"):
//   - Mac and iPhone: the Keychain; Windows: the Credential Manager (keyring).
//   - Android, which has neither: each secret is encrypted (AES-256-GCM) with
//     a key kept in the Android Keystore, which never lets the key leave the
//     phone's secure hardware; the encrypted bytes sit in the app's own data
//     folder, which other apps can't read.

#[cfg(not(target_os = "android"))]
const SERVICE: &str = "com.olivia.academicsapp.blackboard";

#[cfg(not(target_os = "android"))]
fn entry(name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, name).map_err(|e| format!("couldn't open the Keychain: {e}"))
}

/// The secret saved under `name`, if any.
pub fn get(name: &str) -> Option<String> {
    #[cfg(not(target_os = "android"))]
    {
        entry(name).ok()?.get_password().ok()
    }
    #[cfg(target_os = "android")]
    {
        android::get(name)
    }
}

pub fn set(name: &str, value: &str) -> Result<(), String> {
    #[cfg(not(target_os = "android"))]
    {
        entry(name)?.set_password(value).map_err(|e| format!("couldn't save to the Keychain: {e}"))
    }
    #[cfg(target_os = "android")]
    {
        android::set(name, value)
    }
}

/// Removes it (fine if there was none).
pub fn delete(name: &str) -> Result<(), String> {
    #[cfg(not(target_os = "android"))]
    {
        match entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("couldn't remove the saved login: {e}")),
        }
    }
    #[cfg(target_os = "android")]
    {
        android::delete(name)
    }
}

/// Where Android keeps the encrypted secrets: set once at start-up.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn set_data_dir(dir: std::path::PathBuf) {
    #[cfg(target_os = "android")]
    {
        let _ = android::DATA_DIR.set(dir.join("secrets"));
    }
    #[cfg(not(target_os = "android"))]
    let _ = dir;
}

#[cfg(target_os = "android")]
mod android {
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
    use jni::objects::{JByteArray, JObject, JValue};
    use jni::{JNIEnv, JavaVM};
    use sha2::{Digest, Sha256};
    use std::path::PathBuf;
    use std::sync::OnceLock;

    pub static DATA_DIR: OnceLock<PathBuf> = OnceLock::new();
    const KEY_ALIAS: &str = "academics-saved-logins";

    /// A secret's file: named by a hash, so names never shape paths.
    fn file(name: &str) -> Option<PathBuf> {
        Some(DATA_DIR.get()?.join(hex::encode(Sha256::digest(name.as_bytes()))))
    }

    /// Runs `f` with Java, turning a Java exception into an error.
    fn with_java<T>(f: impl for<'a> FnOnce(&mut JNIEnv<'a>) -> jni::errors::Result<T>) -> Result<T, String> {
        let context = ndk_context::android_context();
        let vm = unsafe { JavaVM::from_raw(context.vm().cast()) }.map_err(|e| format!("Android: {e}"))?;
        let mut env = vm.attach_current_thread().map_err(|e| format!("Android: {e}"))?;
        let result = f(&mut env);
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
        result.map_err(|e| format!("Android Keystore: {e}"))
    }

    /// The app's key in the Android Keystore, made the first time.
    fn key<'a>(env: &mut JNIEnv<'a>) -> jni::errors::Result<JObject<'a>> {
        let provider = env.new_string("AndroidKeyStore")?;
        let store = env
            .call_static_method(
                "java/security/KeyStore",
                "getInstance",
                "(Ljava/lang/String;)Ljava/security/KeyStore;",
                &[JValue::Object(&provider)],
            )?
            .l()?;
        env.call_method(&store, "load", "(Ljava/security/KeyStore$LoadStoreParameter;)V", &[JValue::Object(&JObject::null())])?;
        let alias = env.new_string(KEY_ALIAS)?;
        let existing = env
            .call_method(&store, "getKey", "(Ljava/lang/String;[C)Ljava/security/Key;", &[JValue::Object(&alias), JValue::Object(&JObject::null())])?
            .l()?;
        if !existing.is_null() {
            return Ok(existing);
        }
        let aes = env.new_string("AES")?;
        let generator = env
            .call_static_method(
                "javax/crypto/KeyGenerator",
                "getInstance",
                "(Ljava/lang/String;Ljava/lang/String;)Ljavax/crypto/KeyGenerator;",
                &[JValue::Object(&aes), JValue::Object(&provider)],
            )?
            .l()?;
        const BUILDER: &str = "Landroid/security/keystore/KeyGenParameterSpec$Builder;";
        // PURPOSE_ENCRYPT | PURPOSE_DECRYPT
        let builder = env.new_object(
            "android/security/keystore/KeyGenParameterSpec$Builder",
            "(Ljava/lang/String;I)V",
            &[JValue::Object(&alias), JValue::Int(3)],
        )?;
        let gcm = env.new_string("GCM")?;
        let modes = env.new_object_array(1, "java/lang/String", &gcm)?;
        let builder = env
            .call_method(&builder, "setBlockModes", &format!("([Ljava/lang/String;){BUILDER}"), &[JValue::Object(&modes)])?
            .l()?;
        let no_padding = env.new_string("NoPadding")?;
        let paddings = env.new_object_array(1, "java/lang/String", &no_padding)?;
        let builder = env
            .call_method(&builder, "setEncryptionPaddings", &format!("([Ljava/lang/String;){BUILDER}"), &[JValue::Object(&paddings)])?
            .l()?;
        let builder = env.call_method(&builder, "setKeySize", &format!("(I){BUILDER}"), &[JValue::Int(256)])?.l()?;
        let spec = env.call_method(&builder, "build", "()Landroid/security/keystore/KeyGenParameterSpec;", &[])?.l()?;
        env.call_method(&generator, "init", "(Ljava/security/spec/AlgorithmParameterSpec;)V", &[JValue::Object(&spec)])?;
        env.call_method(&generator, "generateKey", "()Ljavax/crypto/SecretKey;", &[])?.l()
    }

    fn cipher<'a>(env: &mut JNIEnv<'a>) -> jni::errors::Result<JObject<'a>> {
        let name = env.new_string("AES/GCM/NoPadding")?;
        env.call_static_method("javax/crypto/Cipher", "getInstance", "(Ljava/lang/String;)Ljavax/crypto/Cipher;", &[JValue::Object(&name)])?
            .l()
    }

    /// 12-byte IV followed by the ciphertext (with its tag).
    fn encrypt(plain: &[u8]) -> Result<Vec<u8>, String> {
        with_java(|env| {
            let key = key(env)?;
            let cipher = cipher(env)?;
            env.call_method(&cipher, "init", "(ILjava/security/Key;)V", &[JValue::Int(1), JValue::Object(&key)])?;
            let iv = JByteArray::from(env.call_method(&cipher, "getIV", "()[B", &[])?.l()?);
            let input = env.byte_array_from_slice(plain)?;
            let sealed = JByteArray::from(env.call_method(&cipher, "doFinal", "([B)[B", &[JValue::Object(&input)])?.l()?);
            let mut out = env.convert_byte_array(&iv)?;
            out.extend(env.convert_byte_array(&sealed)?);
            Ok(out)
        })
    }

    fn decrypt(data: &[u8]) -> Result<Vec<u8>, String> {
        if data.len() < 13 {
            return Err("unreadable saved login".into());
        }
        let (iv, sealed) = data.split_at(12);
        with_java(|env| {
            let key = key(env)?;
            let cipher = cipher(env)?;
            let iv = env.byte_array_from_slice(iv)?;
            let spec = env.new_object("javax/crypto/spec/GCMParameterSpec", "(I[B)V", &[JValue::Int(128), JValue::Object(&iv)])?;
            env.call_method(
                &cipher,
                "init",
                "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V",
                &[JValue::Int(2), JValue::Object(&key), JValue::Object(&spec)],
            )?;
            let input = env.byte_array_from_slice(sealed)?;
            let plain = JByteArray::from(env.call_method(&cipher, "doFinal", "([B)[B", &[JValue::Object(&input)])?.l()?);
            env.convert_byte_array(&plain)
        })
    }

    pub fn get(name: &str) -> Option<String> {
        let stored = std::fs::read_to_string(file(name)?).ok()?;
        let bytes = BASE64.decode(stored.trim()).ok()?;
        String::from_utf8(decrypt(&bytes).ok()?).ok()
    }

    pub fn set(name: &str, value: &str) -> Result<(), String> {
        let path = file(name).ok_or("the app's data folder isn't ready")?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("couldn't save the login: {e}"))?;
        }
        let sealed = encrypt(value.as_bytes())?;
        std::fs::write(&path, BASE64.encode(sealed)).map_err(|e| format!("couldn't save the login: {e}"))
    }

    pub fn delete(name: &str) -> Result<(), String> {
        let Some(path) = file(name) else { return Ok(()) };
        match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("couldn't remove the saved login: {e}")),
        }
    }
}
