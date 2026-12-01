# Copyright (c) Meta Platforms, Inc. and affiliates.
#
# This source code is licensed under the MIT license found in the
# LICENSE file in the root directory of this source tree.

# This CMake file is the default used by apps and is placed inside react-native
# to encapsulate it from user space (so you won't need to touch C++/Cmake code at all on Android).
#
# If you wish to customize it (because you want to manually link a C++ library or pass a custom
# compilation flag) you can:
#
# 1. Copy this CMake file inside the `android/app/src/main/jni` folder of your project
# 2. Copy the OnLoad.cpp (in this same folder) file inside the same folder as above.
# 3. Extend your `android/app/build.gradle` as follows
#
# android {
#    // Other config here...
#    externalNativeBuild {
#        cmake {
#            path "src/main/jni/CMakeLists.txt"
#        }
#    }
# }

cmake_minimum_required(VERSION 3.13)

# Define the library name here.
project(appmodules)

# This file includes all the necessary to let you build your application with the New Architecture.
include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)

# The pre-built react-android AAR is compiled with CMAKE_BUILD_TYPE=Release,
# which sets NDEBUG → REACT_NATIVE_PRODUCTION → RN_DEBUG_STRING_CONVERTIBLE=0.
# The app's Debug build doesn't set NDEBUG, causing the autolinked codegen
# libraries to compile with RN_DEBUG_STRING_CONVERTIBLE=1 and reference
# getDebugValue/getDebugChildren/getDebugProps symbols that don't exist in
# the pre-built library. Force PRODUCTION to match the pre-built library.
target_compile_definitions(common_flags INTERFACE REACT_NATIVE_PRODUCTION)
