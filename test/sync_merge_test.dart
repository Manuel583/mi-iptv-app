import 'package:flutter_test/flutter_test.dart';
import 'package:mi_iptv/sync_merge.dart';

Map<String, dynamic> _p(
  List<Map<String, dynamic>> sources, {
  Map<String, dynamic>? custom,
  Map<String, dynamic>? settings,
}) => {
  'app': 'mi-iptv',
  'settings': settings ?? <String, dynamic>{},
  'custom': custom ?? <String, dynamic>{},
  'sources': sources,
  'files': <String, dynamic>{},
};

void main() {
  test('lista nueva del PC y favorito de este aparato se conservan', () {
    final base = _p(
      [
        {'id': '1', 'name': 'Uno'},
      ],
      custom: {
        'favorites': ['a'],
      },
    );
    final remote = _p(
      [
        {'id': '1', 'name': 'Uno'},
        {'id': '2', 'name': 'PC'},
      ],
      custom: {
        'favorites': ['a'],
      },
    );
    final local = _p(
      [
        {'id': '1', 'name': 'Uno'},
      ],
      custom: {
        'favorites': ['a', 'b'],
      },
    );
    final out = mergePayloads(base, local, remote);
    expect((out['sources'] as List).map((s) => s['id']), ['1', '2']);
    expect(out['custom']['favorites'], ['a', 'b']);
  });

  test('borrar en un aparato borra en todos', () {
    final base = _p([
      {'id': '1'},
      {'id': '2'},
    ]);
    final out = mergePayloads(
      base,
      _p([
        {'id': '2'},
      ]),
      _p([
        {'id': '1'},
      ]),
    );
    expect(out['sources'], isEmpty);
  });

  test('editar aquí gana si Drive no la tocó', () {
    final base = _p([
      {'id': '1', 'url': 'a'},
    ]);
    final out = mergePayloads(
      base,
      _p([
        {'id': '1', 'url': 'b'},
      ]),
      base,
    );
    expect(out['sources'][0]['url'], 'b');
  });

  test('primera vez: gana Drive y se añaden las listas propias', () {
    final out = mergePayloads(
      null,
      _p(
        [
          {'id': '1', 'name': 'Vieja'},
          {'id': '9', 'name': 'Aquí'},
        ],
        settings: {'x': 2},
      ),
      _p(
        [
          {'id': '1', 'name': 'Drive'},
        ],
        settings: {'x': 1},
      ),
    );
    expect((out['sources'] as List).map((s) => s['name']), ['Drive', 'Aquí']);
    expect(out['settings']['x'], 1);
  });
}
