import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {App as YWZPlayerApp} from './src/App';

export default function App() {
  return (
    <SafeAreaProvider>
      <YWZPlayerApp />
    </SafeAreaProvider>
  );
}
