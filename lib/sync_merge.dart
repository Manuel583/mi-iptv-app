// Mezcla de cambios entre aparatos (sincronización con Google Drive).
//
// Se guardan tres fotos de la configuración:
// | "base": lo último que este aparato y Drive tenían en común.
// | "local": lo que hay ahora en este aparato.
// | "remota": lo que hay ahora en Drive (cambiado desde otro aparato).
//
// Para cada lista, cada ajuste y cada personalización se mira quién la
// cambió respecto a la base. Así, si en el PC añades una lista y a la vez en
// el móvil cambias otra, se conservan las dos cosas en vez de ganar solo el
// último aparato que guardó.
import 'dart:convert';

/// Devuelve la configuración mezclada. Si `base` es null (primera vez) gana
/// la remota, salvo las listas que solo existen en este aparato, que se
/// añaden para no perderlas.
Map<String, dynamic> mergePayloads(
  Map<String, dynamic>? base,
  Map<String, dynamic> local,
  Map<String, dynamic> remote,
) {
  final b = base ?? const <String, dynamic>{};
  final firstTime = base == null;
  final out = <String, dynamic>{
    ...remote,
    'app': 'mi-iptv',
    'version': remote['version'] ?? local['version'] ?? 1,
  };

  // Ajustes y personalización: clave a clave.
  for (final part in const ['settings', 'custom']) {
    final bm = _map(b[part]);
    final lm = _map(local[part]);
    final rm = _map(remote[part]);
    final merged = <String, dynamic>{...rm};
    for (final k in {...lm.keys, ...rm.keys}) {
      final localChanged = !firstTime && !_same(lm[k], bm[k]);
      if (localChanged && lm.containsKey(k)) merged[k] = lm[k];
    }
    out[part] = merged;
  }

  // Listas: una a una por su identificador.
  final bs = _byId(b['sources']);
  final ls = _byId(local['sources']);
  final rs = _byId(remote['sources']);
  final lf = _map(local['files']);
  final rf = _map(remote['files']);
  final sources = <Map<String, dynamic>>[];
  final files = <String, dynamic>{};

  void take(String id, bool fromLocal) {
    final s = fromLocal ? ls[id]! : rs[id]!;
    sources.add(s);
    final f = fromLocal ? lf[id] : rf[id];
    if (f != null) {
      files[id] = f;
    } else if ((fromLocal ? rf : lf)[id] != null) {
      files[id] = (fromLocal ? rf : lf)[id];
    }
  }

  // Primero en el orden de Drive, luego las nuevas de este aparato.
  final order = [...rs.keys, ...ls.keys.where((id) => !rs.containsKey(id))];
  for (final id in order) {
    final inB = bs.containsKey(id);
    final inL = ls.containsKey(id);
    final inR = rs.containsKey(id);
    final localChanged =
        inL &&
        (!inB ||
            !_same(ls[id], bs[id]) ||
            !_same(lf[id], _map(b['files'])[id]));
    final remoteChanged = inR && (!inB || !_same(rs[id], bs[id]));
    if (inL && inR) {
      take(id, localChanged && !firstTime);
    } else if (inR) {
      // No está aquí: o la borraste aquí, o es nueva de otro aparato.
      if (firstTime || !inB || remoteChanged) take(id, false);
    } else if (inL) {
      // No está en Drive: o la borraron en otro aparato, o es nueva aquí.
      if (firstTime || !inB || localChanged) take(id, true);
    }
  }
  out['sources'] = sources;
  out['files'] = files;
  return out;
}

Map<String, dynamic> _map(Object? v) =>
    v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};

Map<String, Map<String, dynamic>> _byId(Object? v) {
  final out = <String, Map<String, dynamic>>{};
  if (v is List) {
    for (final s in v) {
      if (s is Map && s['id'] != null) {
        out['${s['id']}'] = Map<String, dynamic>.from(s);
      }
    }
  }
  return out;
}

bool _same(Object? a, Object? b) =>
    jsonEncode(_sorted(a)) == jsonEncode(_sorted(b));

Object? _sorted(Object? v) {
  if (v is Map) {
    final keys = v.keys.map((k) => '$k').toList()..sort();
    return {for (final k in keys) k: _sorted(v[k])};
  }
  if (v is List) return v.map(_sorted).toList();
  return v;
}
