// Retoques de la ventana de Windows que window_manager no hace.
//
// En pantalla completa, Windows 11 sigue redondeando las esquinas de la
// ventana y le pone un borde de 1 píxel, así que se ve un poco el fondo en
// las esquinas y los lados. Mientras dura la pantalla completa se quitan
// (es lo mismo que hacen SDL o Electron) y al salir se deja como estaba.
// En Windows 10 estas opciones no existen y no pasa nada.
import 'dart:ffi';
import 'dart:io';

import 'package:ffi/ffi.dart';
import 'package:flutter/foundation.dart';

typedef _FindNative = IntPtr Function(
  IntPtr,
  IntPtr,
  Pointer<Utf16>,
  Pointer<Utf16>,
);
typedef _FindDart = int Function(int, int, Pointer<Utf16>, Pointer<Utf16>);
typedef _PidNative = Uint32 Function(IntPtr, Pointer<Uint32>);
typedef _PidDart = int Function(int, Pointer<Uint32>);
typedef _DwmSetNative = Int32 Function(IntPtr, Uint32, Pointer<Void>, Uint32);
typedef _DwmSetDart = int Function(int, int, Pointer<Void>, int);

class WinWindow {
  static final _user32 = DynamicLibrary.open('user32.dll');
  static final _dwmapi = DynamicLibrary.open('dwmapi.dll');
  static final _find = _user32.lookupFunction<_FindNative, _FindDart>(
    'FindWindowExW',
  );
  static final _pidOf = _user32.lookupFunction<_PidNative, _PidDart>(
    'GetWindowThreadProcessId',
  );
  static final _dwmSet = _dwmapi.lookupFunction<_DwmSetNative, _DwmSetDart>(
    'DwmSetWindowAttribute',
  );

  static const _cornerPreference = 33; // DWMWA_WINDOW_CORNER_PREFERENCE
  static const _borderColor = 34; // DWMWA_BORDER_COLOR
  static const _cornerDefault = 0; // DWMWCP_DEFAULT
  static const _cornerSquare = 1; // DWMWCP_DONOTROUND
  static const _colorDefault = 0xFFFFFFFF; // DWMWA_COLOR_DEFAULT
  static const _colorNone = 0xFFFFFFFE; // DWMWA_COLOR_NONE

  /// Ventana principal de esta app. Se comprueba el proceso para no tocar
  /// la de otra copia abierta (por ejemplo, la que graba en segundo plano).
  static int _mainWindow() {
    final cls = 'FLUTTER_RUNNER_WIN32_WINDOW'.toNativeUtf16();
    final owner = calloc<Uint32>();
    try {
      var h = 0;
      for (var i = 0; i < 50; i++) {
        h = _find(0, h, cls, nullptr);
        if (h == 0) return 0;
        _pidOf(h, owner);
        if (owner.value == pid) return h;
      }
      return 0;
    } finally {
      calloc.free(cls);
      calloc.free(owner);
    }
  }

  static void _set(int hwnd, int attribute, int value) {
    final v = calloc<Uint32>()..value = value;
    try {
      _dwmSet(hwnd, attribute, v.cast(), sizeOf<Uint32>());
    } finally {
      calloc.free(v);
    }
  }

  /// Esquinas rectas y sin borde durante la pantalla completa; al salir,
  /// como estaba.
  static void fullscreenLook(bool on) {
    if (kIsWeb || !Platform.isWindows) return;
    try {
      final h = _mainWindow();
      if (h == 0) return;
      _set(h, _cornerPreference, on ? _cornerSquare : _cornerDefault);
      _set(h, _borderColor, on ? _colorNone : _colorDefault);
    } catch (e) {
      debugPrint('Ventana a pantalla completa: $e');
    }
  }
}
