import { decryptText, encryptText, type EncryptedText } from './secret-storage';

export type EncryptedHackmdToken = EncryptedText;

export const encryptHackmdToken = (token: string): EncryptedHackmdToken => (
  encryptText(token, 'Could not protect the HackMD token. Your saved settings have not changed.')
);

export const decryptHackmdToken = (value: unknown) => (
  decryptText(value, 'Could not unlock the saved HackMD token. Unlock your system keyring or reconnect in Settings.')
);
