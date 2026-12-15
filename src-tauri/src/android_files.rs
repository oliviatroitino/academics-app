// --- Files on Android ----------------------------------------------------------------
//
// Downloads and topic files go to the phone's Downloads/Academics, visible in
// the Files app. Opening a file or a folder needs Android's own way (an
// "intent"), done in Kotlin: gen/android/…/FileOpener.kt, called from here.

use jni::objects::{JClass, JObject, JString, JValue};
use jni::{JNIEnv, JavaVM};
use std::path::{Path, PathBuf};

/// Runs `f` with Java and the app's FileOpener class.
fn with_opener<T>(
    f: impl for<'a> FnOnce(&mut JNIEnv<'a>, &JClass<'a>, &JObject<'a>) -> jni::errors::Result<T>,
) -> Result<T, String> {
    with_class("com.olivia.academicsapp.FileOpener", f)
}

/// Runs `f` with Java, one of the app's own classes and the app's context.
fn with_class<T>(
    class_name: &str,
    f: impl for<'a> FnOnce(&mut JNIEnv<'a>, &JClass<'a>, &JObject<'a>) -> jni::errors::Result<T>,
) -> Result<T, String> {
    let context = ndk_context::android_context();
    let vm = unsafe { JavaVM::from_raw(context.vm().cast()) }.map_err(|e| format!("Android: {e}"))?;
    let mut env = vm.attach_current_thread().map_err(|e| format!("Android: {e}"))?;
    let result = (|| {
        // The app's own classes need the app's class loader (this thread has the system one).
        let activity = unsafe { JObject::from_raw(context.context().cast()) };
        let loader = env.call_method(&activity, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?.l()?;
        let name = env.new_string(class_name)?;
        let class = env
            .call_method(&loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[JValue::Object(&name)])?
            .l()?;
        let class = JClass::from(class);
        f(&mut env, &class, &activity)
    })();
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    result.map_err(|e| format!("Android: {e}"))
}

fn string(env: &mut JNIEnv, value: JObject) -> jni::errors::Result<String> {
    let value = JString::from(value);
    let text: String = env.get_string(&value)?.into();
    Ok(text)
}

/// The phone's shared Downloads folder.
pub fn downloads_dir() -> Result<PathBuf, String> {
    with_opener(|env, class, _| {
        let dir = env.call_static_method(class, "downloadsDir", "()Ljava/lang/String;", &[])?.l()?;
        string(env, dir)
    })
    .map(PathBuf::from)
}

/// Opens a file in an app that can show it, or a folder in the Files app.
pub fn open(path: &Path, folder: bool) -> Result<(), String> {
    let method = if folder { "openFolder" } else { "openFile" };
    let error = with_opener(|env, class, activity| {
        let path = env.new_string(path.to_string_lossy())?;
        let answer = env
            .call_static_method(
                class,
                method,
                "(Landroid/content/Context;Ljava/lang/String;)Ljava/lang/String;",
                &[JValue::Object(activity), JValue::Object(&path)],
            )?
            .l()?;
        string(env, answer)
    })?;
    match error.as_str() {
        "" => Ok(()),
        "NO_APP" => Err("no app on this phone can open this kind of file".into()),
        other => Err(format!("couldn't open it: {other}")),
    }
}

/// Whether reminders can be exact ("Alarms & reminders" allowed). `open`:
/// if not, open that switch for you to turn on.
pub fn exact_alarms(open: bool) -> Result<bool, String> {
    let allowed = with_class("com.olivia.academicsapp.ExactAlarms", |env, class, context| {
        env.call_static_method(class, "allowed", "(Landroid/content/Context;)Z", &[JValue::Object(context)])?
            .z()
    })?;
    if !allowed && open {
        let error = with_class("com.olivia.academicsapp.ExactAlarms", |env, class, context| {
            let answer = env
                .call_static_method(
                    class,
                    "openSettings",
                    "(Landroid/content/Context;)Ljava/lang/String;",
                    &[JValue::Object(context)],
                )?
                .l()?;
            string(env, answer)
        })?;
        if !error.is_empty() {
            return Err(format!("couldn't open the setting: {error}"));
        }
    }
    Ok(allowed)
}
