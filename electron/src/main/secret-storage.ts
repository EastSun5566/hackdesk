import { safeStorage } from 'electron';

/** Text that only this user's system keyring can open again. */
export type EncryptedText = { version: 1; ciphertext: string };

const unavailableMessage = 'Secure storage is unavailable. Unlock your system keyring and try again.';

function hasInsecureLinuxBackend() {
  if (process.platform !== 'linux') return false;
  const backend = safeStorage.getSelectedStorageBackend();
  return backend === 'basic_text' || backend === 'unknown';
}

function requireSecureStorage() {
  // The synchronous provider exposes Linux's insecure basic_text fallback explicitly.
  if (!safeStorage.isEncryptionAvailable() || hasInsecureLinuxBackend()) {
    throw new Error(unavailableMessage);
  }
}

/** Fails with `failure` when the keyring is there, but doesn't do it. */
export function encryptText(text: string, failure: string): EncryptedText {
  requireSecureStorage();
  try {
    return { version: 1, ciphertext: safeStorage.encryptString(text).toString('base64') };
  } catch {
    throw new Error(failure);
  }
}

function ciphertextOf(value: unknown) {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1
    || !('ciphertext' in value) || typeof value.ciphertext !== 'string' || !value.ciphertext) {
    throw new Error('Invalid envelope.');
  }
  const buffer = Buffer.from(value.ciphertext, 'base64');
  if (buffer.toString('base64') !== value.ciphertext) throw new Error('Invalid encoding.');
  return buffer;
}

/** Fails with `failure` when the keyring is there, but can't open it. */
export async function decryptText(value: unknown, failure: string): Promise<string> {
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'gnome_libsecret') {
    // A locked keyring makes the synchronous provider ask to unlock on the main thread, which
    // freezes every window until the dialog is answered, and libsecret asks up to three times.
    // With the Secret Service, the asynchronous provider asks once, leaves the main thread free
    // and reads the same ciphertext. With KWallet it uses another key and cannot read what the
    // synchronous provider wrote, so every other store stays synchronous. Encryption stays
    // synchronous everywhere: only that provider reports basic_text and an unavailable keyring
    // instead of quietly using a weaker key.
    try {
      return (await safeStorage.decryptStringAsync(ciphertextOf(value))).result;
    } catch {
      throw new Error(failure);
    }
  }
  requireSecureStorage();
  try {
    return safeStorage.decryptString(ciphertextOf(value));
  } catch {
    throw new Error(failure);
  }
}
