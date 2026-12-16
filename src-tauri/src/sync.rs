// --- Sync between devices ---------------------------------------------------------
//
// Your Done marks, own items and course fixes are kept in one encrypted "vault"
// on a small Supabase database (see supabase/schema.sql), so every device you
// sign in on sees the same ones.
//
// No extra account or code: the key comes from your Blackboard password and
// user id, which every one of your devices knows. Argon2id (slow on purpose)
// turns them into 64 bytes:
//   - the first 32 encrypt the data (XChaCha20-Poly1305), on the device;
//   - the last 32 are a token the server checks (it stores only its sha256),
//     so only your devices can read or change your vault.
// The vault's id is a sha256 of the encryption key, so only someone with your
// password can find (or take) your vault, and the server never learns who you
// are, nor your password, nor what's in the vault. Before v0.23.0 the id was
// a sha256 of the Blackboard site and user id (`owner`): such vaults move to
// the new id the first time a newer version syncs (sync_move).
//
// The derived key (never the password) is kept in the iPhone Keychain / Windows
// Credential Manager / Android Keystore (secrets.rs), so sync keeps working
// between sign-ins. A previous key is
// kept after a password change, to re-encrypt the vault with the new one.
// On the Mac it's kept in memory only and made again from the saved login at
// each launch: macOS kept asking "allow access?" for it, even after "Always
// Allow", because the app isn't signed by an Apple developer.

use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use chacha20poly1305::{
    aead::{Aead, AeadCore, KeyInit, OsRng, Payload},
    XChaCha20Poly1305, XNonce,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// The sync database. The publishable key is public by design: the database
/// only allows the three checked functions in supabase/schema.sql.
const SUPABASE_URL: &str = "https://lfzdayibejargnkmewds.supabase.co";
const SUPABASE_KEY: &str = "sb_publishable_yHwbMwlxVJqrJn6QVg1ocA_zPVB060V";

#[cfg(not(any(target_os = "android", target_os = "macos")))]
const KEYCHAIN_SERVICE: &str = "com.olivia.academicsapp.sync";
#[cfg(not(any(target_os = "android", target_os = "macos")))]
const KEYCHAIN_ACCOUNT: &str = "key";
/// Android: the keys' name in secrets.rs (encrypted with the Keystore).
#[cfg(target_os = "android")]
const ANDROID_SECRET: &str = "sync-key";

/// One person's vault key, derived from their password.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VaultKey {
    /// Which vault (hex sha256 of the key; see `key_vault_id`).
    pub vault_id: String,
    /// Encryption key (hex, 32 bytes).
    pub key: String,
    /// Token the server checks (hex, 32 bytes).
    pub token: String,
    /// Whose it is (hex sha256 of site + user id; `owner_id`): tells apart
    /// the keys of different Blackboard users on one device, and was the
    /// vault id before v0.23.0. Empty in keys saved by older versions until
    /// `normalize` fills it in.
    #[serde(default)]
    pub owner: String,
}

/// What the Keychain keeps: the current key, and the one before a password change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredKeys {
    pub current: VaultKey,
    pub previous: Option<VaultKey>,
}

/// Who a key belongs to: a Blackboard site ("ucjc.blackboard.com") and user id.
/// This was the vault id before v0.23.0.
pub fn owner_id(host: &str, user_id: &str) -> String {
    hex::encode(Sha256::digest(format!("academics-sync-id-v1|{host}|{user_id}")))
}

/// The vault id for an encryption key (hex): nobody can work it out without
/// the key, which only comes from your password.
fn key_vault_id(key: &str) -> String {
    hex::encode(Sha256::digest(format!("academics-sync-id-v2|{key}")))
}

/// Keys saved by versions before v0.23.0 have the old vault id: keep that as
/// the owner, and use the key's own vault id.
fn normalize(mut key: VaultKey) -> VaultKey {
    if key.owner.is_empty() {
        key.owner = key.vault_id.clone();
    }
    key.vault_id = key_vault_id(&key.key);
    key
}

/// Derives the vault key from the password. Takes about half a second.
pub fn derive_key(host: &str, user_id: &str, password: &str) -> Result<VaultKey, String> {
    let salt = Sha256::digest(format!("academics-sync-salt-v1|{host}|{user_id}"));
    // 64 MiB, 3 passes: OWASP's recommended Argon2id strength.
    let params = Params::new(64 * 1024, 3, 1, Some(64)).map_err(|e| e.to_string())?;
    let mut out = [0u8; 64];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), &salt[..16], &mut out)
        .map_err(|e| format!("couldn't derive the sync key: {e}"))?;
    let key = hex::encode(&out[..32]);
    Ok(VaultKey {
        vault_id: key_vault_id(&key),
        key,
        token: hex::encode(&out[32..]),
        owner: owner_id(host, user_id),
    })
}

fn cipher(key: &VaultKey) -> Result<XChaCha20Poly1305, String> {
    let bytes = hex::decode(&key.key).map_err(|_| "bad sync key".to_string())?;
    XChaCha20Poly1305::new_from_slice(&bytes).map_err(|_| "bad sync key".to_string())
}

/// Encrypts text: base64(24-byte nonce + ciphertext), bound to the vault id.
pub fn encrypt(key: &VaultKey, plain: &str) -> Result<String, String> {
    let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
    let sealed = cipher(key)?
        .encrypt(&nonce, Payload { msg: plain.as_bytes(), aad: key.vault_id.as_bytes() })
        .map_err(|_| "couldn't encrypt the sync data".to_string())?;
    let mut out = nonce.to_vec();
    out.extend_from_slice(&sealed);
    Ok(BASE64.encode(out))
}

/// Decrypts what `encrypt` made. Fails if the key is wrong or the data was changed.
pub fn decrypt(key: &VaultKey, data: &str) -> Result<String, String> {
    let bytes = BASE64.decode(data).map_err(|_| "unreadable sync data".to_string())?;
    if bytes.len() < 24 {
        return Err("unreadable sync data".into());
    }
    let (nonce, sealed) = bytes.split_at(24);
    let plain = cipher(key)?
        .decrypt(XNonce::from_slice(nonce), Payload { msg: sealed, aad: key.vault_id.as_bytes() })
        .map_err(|_| "WRONG_KEY".to_string())?;
    String::from_utf8(plain).map_err(|_| "unreadable sync data".into())
}

// --- The Keychain ---------------------------------------------------------------

#[cfg(not(any(target_os = "android", target_os = "macos")))]
fn keychain_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT)
        .map_err(|e| format!("couldn't open the Keychain: {e}"))
}

/// The keys as last read or written, so the Keychain is read once per launch:
/// every read can make macOS ask "allow access?" again, and sync runs every
/// 30 s. `None`: not read yet; `Some(None)`: read, and there's no key.
static CACHE: std::sync::Mutex<Option<Option<StoredKeys>>> = std::sync::Mutex::new(None);

fn cached() -> Option<Option<StoredKeys>> {
    CACHE.lock().ok()?.clone()
}

fn set_cache(keys: Option<StoredKeys>) {
    if let Ok(mut cache) = CACHE.lock() {
        *cache = Some(keys);
    }
}

pub fn load_keys() -> Option<StoredKeys> {
    if let Some(keys) = cached() {
        return keys;
    }
    #[cfg(not(any(target_os = "android", target_os = "macos")))]
    let keys: Option<StoredKeys> = keychain_entry()
        .ok()
        .and_then(|entry| entry.get_password().ok())
        .and_then(|json| serde_json::from_str(&json).ok());
    #[cfg(target_os = "android")]
    let keys: Option<StoredKeys> = crate::secrets::get(ANDROID_SECRET).and_then(|json| serde_json::from_str(&json).ok());
    #[cfg(target_os = "macos")]
    let keys: Option<StoredKeys> = None;
    let keys = keys.map(|k| StoredKeys { current: normalize(k.current), previous: k.previous.map(normalize) });
    set_cache(keys.clone());
    keys
}

/// Saves the keys, only touching the Keychain when they changed.
pub fn store_keys(keys: &StoredKeys) -> Result<(), String> {
    if load_keys().as_ref() == Some(keys) {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        set_cache(Some(keys.clone()));
        Ok(())
    }
    #[cfg(not(any(target_os = "android", target_os = "macos")))]
    {
        let json = serde_json::to_string(keys).map_err(|e| e.to_string())?;
        keychain_entry()?
            .set_password(&json)
            .map_err(|e| format!("couldn't save the sync key: {e}"))?;
        set_cache(Some(keys.clone()));
        Ok(())
    }
    #[cfg(target_os = "android")]
    {
        let json = serde_json::to_string(keys).map_err(|e| e.to_string())?;
        crate::secrets::set(ANDROID_SECRET, &json).map_err(|e| format!("couldn't save the sync key: {e}"))?;
        set_cache(Some(keys.clone()));
        Ok(())
    }
}

pub fn forget_keys() {
    #[cfg(target_os = "android")]
    let _ = crate::secrets::delete(ANDROID_SECRET);
    #[cfg(not(any(target_os = "android", target_os = "macos")))]
    if let Ok(entry) = keychain_entry() {
        let _ = entry.delete_credential();
    }
    set_cache(None);
}

/// After deriving `new`: keep it, and keep the old key as `previous` when the
/// password changed (same person, different key), so the vault can move to
/// the new key.
pub fn remember_key(new: VaultKey) -> Result<(), String> {
    let previous = match load_keys() {
        Some(old) if old.current.owner == new.owner && old.current != new => {
            Some(old.current)
        }
        Some(old) if old.current == new => old.previous,
        _ => None,
    };
    store_keys(&StoredKeys { current: new, previous })
}

// --- Old vaults --------------------------------------------------------------------
//
// Your data can still be in a vault the current key doesn't point to: the one
// from before a password change (`previous`), or, from versions before
// v0.23.0, the one at your `owner` id. A sync finds it, and either moves it to
// the current key (sync_move) or, if the current vault exists too, merges it
// in and deletes it (sync_absorb).

/// The old vault the last pull found (until it's moved or absorbed).
static OLD_VAULT: std::sync::Mutex<Option<VaultKey>> = std::sync::Mutex::new(None);
/// Whether this launch already looked for a vault at the old `owner` id (once
/// per launch: devices still on an older version may write there again).
static OWNER_ID_CHECKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Where your data may still be, other than the current vault: a VaultKey
/// per place, with the key and token that open it. `all`: also the old
/// `owner` id even if this launch already checked it (to delete everything).
pub fn old_vaults(keys: &StoredKeys, all: bool) -> Vec<VaultKey> {
    let mut places = Vec::new();
    if let Some(previous) = &keys.previous {
        places.push(previous.clone());
    }
    if all || !OWNER_ID_CHECKED.load(std::sync::atomic::Ordering::Relaxed) {
        for key in std::iter::once(&keys.current).chain(keys.previous.as_ref()) {
            places.push(VaultKey { vault_id: key.owner.clone(), ..key.clone() });
        }
    }
    places
}

pub fn set_old_vault(old: Option<VaultKey>) {
    if let Ok(mut slot) = OLD_VAULT.lock() {
        *slot = old;
    }
}

pub fn old_vault() -> Option<VaultKey> {
    OLD_VAULT.lock().ok()?.clone()
}

/// No old vault left to find this launch (none was there, or it's moved).
pub fn old_vaults_done() {
    OWNER_ID_CHECKED.store(true, std::sync::atomic::Ordering::Relaxed);
    set_old_vault(None);
}

// --- The server -------------------------------------------------------------------

/// Calls one of the vault functions. Server errors come back as their message
/// ("WRONG_KEY", "CONFLICT"), anything else as a readable error.
async fn rpc(function: &str, body: Value) -> Result<Value, String> {
    let response = reqwest::Client::new()
        .post(format!("{SUPABASE_URL}/rest/v1/rpc/{function}"))
        .header("apikey", SUPABASE_KEY)
        .header("Authorization", format!("Bearer {SUPABASE_KEY}"))
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| format!("couldn't reach the sync server: {e}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    let value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if status.is_success() {
        return Ok(value);
    }
    match value["message"].as_str() {
        Some(m @ ("WRONG_KEY" | "CONFLICT" | "NO_VAULT" | "FULL" | "SERVER_FULL")) => Err(m.to_string()),
        Some(m) => Err(format!("sync server: {m}")),
        None => Err(format!("sync server: HTTP {}", status.as_u16())),
    }
}

/// The vault's encrypted data and version, or None if there's none yet.
pub async fn get(key: &VaultKey) -> Result<Option<(String, i64)>, String> {
    let rows = rpc("sync_get", json!({ "p_id": key.vault_id, "p_token": key.token })).await?;
    Ok(rows.as_array().and_then(|r| r.first()).and_then(|row| {
        Some((row["data"].as_str()?.to_string(), row["version"].as_i64()?))
    }))
}

/// Saves encrypted data based on `base_version` (0 if new); returns the new version.
pub async fn put(key: &VaultKey, data: &str, base_version: i64) -> Result<i64, String> {
    rpc(
        "sync_put",
        json!({ "p_id": key.vault_id, "p_token": key.token, "p_data": data, "p_base_version": base_version }),
    )
    .await?
    .as_i64()
    .ok_or_else(|| "sync server: unexpected answer".into())
}

/// Moves the vault (and its files) from `old` to `new`, saving data encrypted
/// with `new`; returns the new version.
pub async fn move_vault(old: &VaultKey, new: &VaultKey, data: &str, base_version: i64) -> Result<i64, String> {
    rpc(
        "sync_move",
        json!({
            "p_old_id": old.vault_id, "p_old_token": old.token,
            "p_new_id": new.vault_id, "p_new_token": new.token,
            "p_data": data, "p_base_version": base_version
        }),
    )
    .await?
    .as_i64()
    .ok_or_else(|| "sync server: unexpected answer".into())
}

/// After `old`'s data was merged into `new`: moves its files and deletes it.
pub async fn absorb(old: &VaultKey, new: &VaultKey) -> Result<(), String> {
    rpc(
        "sync_absorb",
        json!({
            "p_old_id": old.vault_id, "p_old_token": old.token,
            "p_new_id": new.vault_id, "p_new_token": new.token
        }),
    )
    .await
    .map(|_| ())
}

/// Deletes the vault; true if there was one.
pub async fn delete(key: &VaultKey) -> Result<bool, String> {
    rpc("sync_delete", json!({ "p_id": key.vault_id, "p_token": key.token }))
        .await?
        .as_bool()
        .ok_or_else(|| "sync server: unexpected answer".into())
}

// --- Topic files ------------------------------------------------------------------
//
// Each file gets its own random key, kept only in the (encrypted) vault, so a
// password change never has to re-encrypt files.

/// A new file id and key (hex).
pub fn new_file_key() -> (String, String) {
    use chacha20poly1305::aead::rand_core::RngCore;
    let mut id = [0u8; 16];
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut id);
    OsRng.fill_bytes(&mut key);
    (hex::encode(id), hex::encode(key))
}

fn file_cipher(file_key: &str) -> Result<XChaCha20Poly1305, String> {
    let bytes = hex::decode(file_key).map_err(|_| "bad file key".to_string())?;
    XChaCha20Poly1305::new_from_slice(&bytes).map_err(|_| "bad file key".to_string())
}

/// Encrypts a file: base64(nonce + ciphertext), bound to its id.
pub fn seal_file(file_id: &str, file_key: &str, bytes: &[u8]) -> Result<String, String> {
    let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
    let sealed = file_cipher(file_key)?
        .encrypt(&nonce, Payload { msg: bytes, aad: file_id.as_bytes() })
        .map_err(|_| "couldn't encrypt the file".to_string())?;
    let mut out = nonce.to_vec();
    out.extend_from_slice(&sealed);
    Ok(BASE64.encode(out))
}

/// Decrypts what `seal_file` made.
pub fn open_file(file_id: &str, file_key: &str, data: &str) -> Result<Vec<u8>, String> {
    let bytes = BASE64.decode(data).map_err(|_| "unreadable file".to_string())?;
    if bytes.len() < 24 {
        return Err("unreadable file".into());
    }
    let (nonce, sealed) = bytes.split_at(24);
    file_cipher(file_key)?
        .decrypt(XNonce::from_slice(nonce), Payload { msg: sealed, aad: file_id.as_bytes() })
        .map_err(|_| "unreadable file".to_string())
}

pub async fn file_put(key: &VaultKey, file_id: &str, data: &str) -> Result<(), String> {
    rpc(
        "sync_file_put",
        json!({ "p_id": key.vault_id, "p_token": key.token, "p_file_id": file_id, "p_data": data }),
    )
    .await
    .map(|_| ())
}

/// The file's encrypted data, or None if it isn't on the server.
pub async fn file_get(key: &VaultKey, file_id: &str) -> Result<Option<String>, String> {
    let value = rpc("sync_file_get", json!({ "p_id": key.vault_id, "p_token": key.token, "p_file_id": file_id })).await?;
    Ok(value.as_str().map(str::to_string))
}

pub async fn file_delete(key: &VaultKey, file_id: &str) -> Result<bool, String> {
    rpc("sync_file_delete", json!({ "p_id": key.vault_id, "p_token": key.token, "p_file_id": file_id }))
        .await?
        .as_bool()
        .ok_or_else(|| "sync server: unexpected answer".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_password_same_key_other_password_other_key() {
        let a = derive_key("ucjc.blackboard.com", "_123_1", "secret").unwrap();
        let b = derive_key("ucjc.blackboard.com", "_123_1", "secret").unwrap();
        let c = derive_key("ucjc.blackboard.com", "_123_1", "other").unwrap();
        assert_eq!(a, b);
        assert_eq!(a.owner, c.owner);
        assert_ne!(a.vault_id, c.vault_id);
        assert_ne!(a.key, c.key);
        assert_ne!(a.token, c.token);
        let d = derive_key("ucjc.blackboard.com", "_124_1", "secret").unwrap();
        assert_ne!(a.owner, d.owner);
        assert_ne!(a.vault_id, d.vault_id);
    }

    #[test]
    fn keys_from_older_versions_get_the_new_vault_id() {
        let new = derive_key("ucjc.blackboard.com", "_123_1", "secret").unwrap();
        let old = VaultKey { vault_id: new.owner.clone(), owner: String::new(), ..new.clone() };
        let json = serde_json::to_string(&StoredKeys { current: old, previous: None }).unwrap();
        let json = json.replace(",\"owner\":\"\"", "");
        assert!(!json.contains("owner"));
        let loaded: StoredKeys = serde_json::from_str(&json).unwrap();
        assert_eq!(normalize(loaded.current), new);
    }

    #[test]
    fn encrypts_and_rejects_the_wrong_key() {
        let key = derive_key("ucjc.blackboard.com", "_123_1", "secret").unwrap();
        let sealed = encrypt(&key, "{\"done\":1}").unwrap();
        assert_eq!(decrypt(&key, &sealed).unwrap(), "{\"done\":1}");
        let wrong = derive_key("ucjc.blackboard.com", "_123_1", "other").unwrap();
        assert_eq!(decrypt(&wrong, &sealed).unwrap_err(), "WRONG_KEY");
    }
}
