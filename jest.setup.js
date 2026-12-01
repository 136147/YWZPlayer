/* eslint-env jest */
// AsyncStorage 官方提供的内存实现，避免每个测试文件重复 mock
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
