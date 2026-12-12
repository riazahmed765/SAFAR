import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { AuthProvider } from '../src/auth/AuthProvider';
import WalletPushObserver from '../src/components/WalletPushObserver';

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#F4F5EF' } }} />
      <WalletPushObserver/>
    </AuthProvider>
  );
}
