import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';

async function shareFile(name: string, mime: string, content: string | Uint8Array) {
  if (!(await isAvailableAsync())) throw new Error('File sharing is unavailable on this device.');
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  try {
    file.write(content);
    await shareAsync(file.uri, { mimeType: mime, dialogTitle: 'Save Grantum document' });
  } finally {
    file.delete();
  }
}

export function downloadFile(name: string, mime: string, base64: string) {
  return shareFile(
    name,
    mime,
    Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
  );
}

export function downloadAccountJson(content: string) {
  return shareFile('grantum-account.json', 'application/json', content);
}
