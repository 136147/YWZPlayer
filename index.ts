import {AppRegistry} from 'react-native';

import App from './App';
import {name as appName} from './app.json';
import {installGlobalErrorHandler} from './src/utils/globalErrorHandler';

installGlobalErrorHandler();

AppRegistry.registerComponent(appName, () => App);
