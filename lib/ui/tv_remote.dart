// Manejo con el mando de Fire TV / Android TV.
//
// Flutter ya mueve el foco con las flechas entre botones y opciones, pero los
// campos de texto se comportan como en un móvil: se quedan con las flechas y
// el botón OK no hace nada. Aquí, sólo en televisores:
// | OK sobre un campo de texto abre el teclado.
// | Arriba/abajo sobre un campo de texto pasan al renglón anterior/siguiente.
// | Izquierda/derecha salen del campo cuando el cursor está en un extremo.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

class TvRemote extends StatelessWidget {
  const TvRemote({super.key, required this.child});

  final Widget child;

  static EditableTextState? _editable(FocusNode? node) {
    final ctx = node?.context;
    if (ctx == null) return null;
    if (ctx is StatefulElement && ctx.state is EditableTextState) {
      return ctx.state as EditableTextState;
    }
    return ctx.findAncestorStateOfType<EditableTextState>();
  }

  static bool _move(FocusNode node, TraversalDirection dir) {
    if (node.focusInDirection(dir)) return true;
    switch (dir) {
      case TraversalDirection.down:
      case TraversalDirection.right:
        return node.nextFocus();
      case TraversalDirection.up:
      case TraversalDirection.left:
        return node.previousFocus();
    }
  }

  static KeyEventResult _onKey(FocusNode _, KeyEvent e) {
    if (e is! KeyDownEvent && e is! KeyRepeatEvent) {
      return KeyEventResult.ignored;
    }
    final node = FocusManager.instance.primaryFocus;
    final ed = _editable(node);
    if (node == null || ed == null) return KeyEventResult.ignored;
    final k = e.logicalKey;
    if (k == LogicalKeyboardKey.select ||
        k == LogicalKeyboardKey.enter ||
        k == LogicalKeyboardKey.numpadEnter ||
        k == LogicalKeyboardKey.gameButtonA) {
      if (e is KeyDownEvent) ed.requestKeyboard();
      return KeyEventResult.handled;
    }
    if (k == LogicalKeyboardKey.arrowDown) {
      _move(node, TraversalDirection.down);
      return KeyEventResult.handled;
    }
    if (k == LogicalKeyboardKey.arrowUp) {
      _move(node, TraversalDirection.up);
      return KeyEventResult.handled;
    }
    final value = ed.textEditingValue;
    final sel = value.selection;
    final atStart = !sel.isValid || (sel.isCollapsed && sel.baseOffset <= 0);
    final atEnd =
        !sel.isValid ||
        (sel.isCollapsed && sel.baseOffset >= value.text.length);
    if (k == LogicalKeyboardKey.arrowLeft && atStart) {
      return node.focusInDirection(TraversalDirection.left)
          ? KeyEventResult.handled
          : KeyEventResult.ignored;
    }
    if (k == LogicalKeyboardKey.arrowRight && atEnd) {
      return node.focusInDirection(TraversalDirection.right)
          ? KeyEventResult.handled
          : KeyEventResult.ignored;
    }
    return KeyEventResult.ignored;
  }

  /// Para los campos de un formulario: al pulsar "Siguiente" o "Hecho" en el
  /// teclado de la tele, pasar siempre al renglón siguiente (algunos teclados
  /// de Fire TV mandan una acción que Flutter no entiende como "siguiente").
  static void next(BuildContext context) {
    final node = FocusManager.instance.primaryFocus;
    if (node != null && node.context != null) {
      node.nextFocus();
    } else {
      FocusScope.of(context).nextFocus();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Focus(
      canRequestFocus: false,
      skipTraversal: true,
      onKeyEvent: _onKey,
      child: child,
    );
  }
}
