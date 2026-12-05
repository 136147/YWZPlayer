import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {App as YWZPlayerApp} from './src/App';
import {StableBottomSafeArea} from './src/components/StableBottomSafeArea';

export default function App() {
  return (
    <SafeAreaProvider>
      {/* 冻结底部 inset：沉浸式下系统导航栏临时浮出时不再把界面顶起来（需求3 错位） */}
      <StableBottomSafeArea>
        <YWZPlayerApp />
      </StableBottomSafeArea>
    </SafeAreaProvider>
  );
}
