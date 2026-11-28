import { Platform } from 'react-native';

export async function googleLogin() {
  const { googleClientId, grantumAuth } = await import('./firebaseSession');
  if (!googleClientId) throw new Error('Google sign-in requires a configured Grantum build.');
  const { GoogleAuthProvider, signInWithCredential } = await import('@firebase/auth');
  const { GoogleSignin, isSuccessResponse } =
    await import('@react-native-google-signin/google-signin');
  GoogleSignin.configure({ webClientId: googleClientId });
  if (Platform.OS === 'android') await GoogleSignin.hasPlayServices();
  const result = await GoogleSignin.signIn();
  if (isSuccessResponse(result)) {
    if (!result.data.idToken) throw new Error('Google did not return a sign-in credential.');
    await signInWithCredential(grantumAuth(), GoogleAuthProvider.credential(result.data.idToken));
  }
}
