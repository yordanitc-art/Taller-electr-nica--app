/* Inventario Taller · Simulador de circuitos (se carga solo al abrir la sección) */
/* ---- sim_core ---- */
/* =====================================================================
   MOTOR DE SIMULACIÓN ELÉCTRICA (núcleo): análisis nodal modificado (MNA),
   punto de operación (CC) y transitorio, con modelos genéricos aproximados.
   Unidades SI. Sin dependencias. Funciona en navegador (window.TLSIM) y en node.
   ===================================================================== */
(function (root) {
  'use strict';
  var VT = 0.025852, GMIN = 1e-12;

  /* ---------------- formato y lectura de números ---------------- */
  var PREF = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
  function fmt(v, u, c) {
    c = c || 3; u = u || '';
    if (v === null || v === undefined || typeof v !== 'number' || !isFinite(v)) return '—';
    if (v === 0) return '0 ' + u;
    var a = Math.abs(v), pf = PREF[PREF.length - 1];
    for (var i = 0; i < PREF.length; i++) { if (a >= PREF[i][0] * 0.9995) { pf = PREF[i]; break; } }
    var s = String(Number((v / pf[0]).toPrecision(c))).replace('.', ',');
    return s + ' ' + pf[1] + u;
  }
  var MUL = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
  function num(t) {
    if (typeof t === 'number') return t;
    t = String(t === null || t === undefined ? '' : t).trim().replace(/\s+/g, '');
    if (!t) return NaN;
    var m = /^([+-]?\d+)([pnuµmkKMG])(\d+)$/.exec(t);
    if (m) return parseFloat(m[1] + '.' + m[3]) * MUL[m[2]];
    m = /^([+-]?(?:\d+[.,]?\d*|[.,]\d+)(?:[eE][+-]?\d+)?)(meg|MEG|Meg|[pnuµmkKMG])?(?:ohm|Ohm|Ω|Hz|HZ|hz|[VAFHWs])?$/.exec(t);
    if (!m) return NaN;
    var x = parseFloat(m[1].replace(',', '.'));
    if (m[2]) x *= /^meg$/i.test(m[2]) ? 1e6 : MUL[m[2]];
    return x;
  }

  /* ---------------- catálogo de tipos (rangos realistas) ---------------- */
  function P(etq, def, min, max, u, o) { var r = { etq: etq, def: def, min: min, max: max, u: u || '' }; if (o) for (var k in o) r[k] = o[k]; return r; }
  function SEL(etq, def, ops) { return { etq: etq, def: def, opciones: ops, sel: true }; }
  function BOOL(etq, def) { return { etq: etq, def: def, bool: true }; }
  var ZENER = [2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100, 110, 120, 130, 150, 160, 180, 200];
  var TIPOS = {};
  function T(clave, nombre, desc, pines, p, corto) { TIPOS[clave] = { nombre: nombre, desc: desc, pines: pines, p: p, corto: corto || function () { return ''; } }; }

  T('R', 'Resistencia', 'Resistencia fija ideal con límite de potencia.', ['A', 'B'],
    { ohm: P('Resistencia', 1000, 0.01, 1e8, 'Ω', { log: true, serie: 'E24' }), pot: P('Potencia máx.', 0.25, 0.05, 100, 'W', { opciones: [0.125, 0.25, 0.5, 1, 2, 5, 10, 25] }) },
    function (p) { return fmt(p.ohm, 'Ω'); });
  T('POT', 'Potenciómetro', 'Resistencia variable de tres pines (A, cursor W, B).', ['A', 'W', 'B'],
    { ohm: P('Resistencia total', 10000, 10, 1e7, 'Ω', { log: true, serie: 'E12' }), pos: P('Posición del cursor', 0.5, 0, 1, '', { paso: 0.01 }) },
    function (p) { return fmt(p.ohm, 'Ω') + ' ' + Math.round(p.pos * 100) + '%'; });
  T('NTC', 'Termistor NTC', 'Resistencia que baja al subir la temperatura (R25 y beta).', ['A', 'B'],
    { r25: P('Resistencia a 25 °C', 10000, 10, 1e6, 'Ω', { log: true, serie: 'E12' }), beta: P('Beta', 3950, 2000, 6000, 'K'), temp: P('Temperatura', 25, -40, 150, '°C') },
    function (p) { return fmt(p.r25, 'Ω') + ' NTC'; });
  T('C', 'Capacitor', 'Capacitor con ESR y voltaje máximo. A es el positivo si es polarizado.', ['A', 'B'],
    { f: P('Capacidad', 1e-6, 1e-12, 10, 'F', { log: true, serie: 'E12' }), esr: P('ESR', 0.05, 0, 10, 'Ω'), vmax: P('Voltaje máx.', 50, 2, 1000, 'V', { opciones: [6.3, 10, 16, 25, 35, 50, 63, 100, 160, 250, 400, 450, 630] }), polar: BOOL('Polarizado', false), v0: P('Carga inicial (vacío = usar CC)', null, -1000, 1000, 'V', { opcional: true }) },
    function (p) { return fmt(p.f, 'F'); });
  T('L', 'Bobina', 'Inductor con resistencia serie y corriente máxima.', ['A', 'B'],
    { h: P('Inductancia', 1e-3, 1e-9, 10, 'H', { log: true, serie: 'E12' }), rs: P('Resistencia serie', 0.1, 0, 100, 'Ω'), imax: P('Corriente máx.', 1, 0.01, 100, 'A') },
    function (p) { return fmt(p.h, 'H'); });
  T('V', 'Fuente / generador', 'Fuente de voltaje: continua, seno, cuadrada, triangular o pulso.', ['P', 'N'],
    { forma: SEL('Forma de onda', 'cc', ['cc', 'seno', 'cuadrada', 'triangular', 'pulso']), amp: P('Amplitud / nivel', 5, 0, 1000, 'V'), offset: P('Offset', 0, -1000, 1000, 'V'), f: P('Frecuencia', 1000, 0.01, 1e7, 'Hz', { log: true }), duty: P('Ciclo de trabajo', 50, 1, 99, '%'), fase: P('Fase', 0, -360, 360, '°'), rint: P('Resistencia interna', 0, 0, 1000, 'Ω') },
    function (p) { return p.forma === 'cc' ? fmt(p.amp, 'V') : fmt(p.amp, 'V') + ' ' + fmt(p.f, 'Hz'); });
  T('BAT', 'Batería', 'Batería con resistencia interna.', ['P', 'N'],
    { v: P('Voltaje', 9, 0.1, 1000, 'V'), rint: P('Resistencia interna', 0.1, 0, 100, 'Ω') },
    function (p) { return fmt(p.v, 'V'); });
  T('I', 'Fuente de corriente', 'Entrega una corriente fija: sale por P y vuelve por N.', ['P', 'N'],
    { i: P('Corriente', 0.01, 0, 100, 'A', { log: true }) },
    function (p) { return fmt(p.i, 'A'); });
  T('SW', 'Interruptor / pulsador', 'Interruptor manual ideal (cerrado o abierto).', ['A', 'B'],
    { cerrado: BOOL('Cerrado', false), ron: P('Resistencia cerrado', 0.01, 0.001, 10, 'Ω'), roff: P('Resistencia abierto', 1e9, 1e6, 1e12, 'Ω') },
    function (p) { return p.cerrado ? 'cerrado' : 'abierto'; });
  T('D', 'Diodo', 'Diodo genérico aproximado: de señal, rectificador o Schottky.', ['A', 'K'],
    { modelo: SEL('Tipo', 'rectificador', ['señal', 'rectificador', 'schottky']), imax: P('Corriente máx.', 1, 0.01, 100, 'A') },
    function (p) { return p.modelo === 'rectificador' ? 'rectif.' : p.modelo; });
  T('DZ', 'Diodo Zener', 'Diodo Zener: regula en inversa al voltaje Zener (a unos 5 mA).', ['A', 'K'],
    { vz: P('Voltaje Zener', 5.1, 2.4, 200, 'V', { opciones: ZENER }), rz: P('Resistencia dinámica', 10, 0.5, 500, 'Ω'), pmax: P('Potencia máx.', 0.5, 0.25, 50, 'W', { opciones: [0.25, 0.5, 1, 1.3, 2, 5, 10] }) },
    function (p) { return fmt(p.vz, 'V'); });
  T('LED', 'LED', 'Diodo emisor de luz; el brillo sigue a la corriente.', ['A', 'K'],
    { color: SEL('Color', 'rojo', ['rojo', 'amarillo', 'verde', 'azul', 'blanco']), imax: P('Corriente máx.', 0.02, 0.001, 0.1, 'A') },
    function (p) { return p.color; });
  T('Q', 'Transistor bipolar', 'BJT genérico aproximado (modelo Ebers-Moll con efecto Early).', ['C', 'B', 'E'],
    { tipo: SEL('Tipo', 'NPN', ['NPN', 'PNP']), bf: P('Ganancia hFE', 100, 10, 1000, '', { log: true }), is: P('Corriente de saturación', 1e-14, 1e-16, 1e-12, 'A', { log: true }), vaf: P('Voltaje Early', 100, 20, 500, 'V'), pmax: P('Potencia máx.', 0.5, 0.1, 100, 'W'), icmax: P('Corriente máx.', 0.8, 0.05, 50, 'A') },
    function (p) { return p.tipo; });
  T('M', 'MOSFET', 'MOSFET de enriquecimiento genérico aproximado (modelo de nivel 1 con diodo de cuerpo).', ['D', 'G', 'S'],
    { tipo: SEL('Canal', 'N', ['N', 'P']), vth: P('Voltaje umbral Vth', 3, 0.5, 6, 'V'), kp: P('Ganancia Kp', 2, 0.01, 100, 'A/V²', { log: true }), pmax: P('Potencia máx.', 2, 0.25, 300, 'W'), idmax: P('Corriente máx.', 10, 0.1, 200, 'A') },
    function (p) { return p.tipo + '-MOS'; });
  T('OA', 'Amplificador operacional', 'Op-amp genérico con salida limitada por los rieles de alimentación.', ['INP', 'INN', 'OUT', 'VP', 'VN'],
    { ganancia: P('Ganancia', 1e5, 1e3, 1e7, '', { log: true }), margen: P('Margen al riel', 1.5, 0, 3, 'V') },
    function () { return ''; });
  T('TR', 'Transformador', 'Dos devanados acoplados con relación Np/Ns, inductancia y resistencias.', ['P1', 'P2', 'S1', 'S2'],
    { relacion: P('Relación Np/Ns', 10, 0.05, 100, '', { log: true }), lp: P('Inductancia primario', 5, 0.001, 100, 'H', { log: true }), k: P('Acoplamiento', 0.98, 0.5, 0.999, ''), rp: P('R primario', 10, 0, 500, 'Ω'), rs: P('R secundario', 0.5, 0, 100, 'Ω') },
    function (p) { return fmt(p.relacion, '') + ':1'; });
  T('PUENTE', 'Puente rectificador', 'Cuatro diodos en puente: AC1, AC2 de entrada, POS y NEG de salida.', ['AC1', 'AC2', 'POS', 'NEG'],
    { modelo: SEL('Diodos', 'rectificador', ['rectificador', 'schottky']) }, function (p) { return p.modelo === 'rectificador' ? 'rectif.' : p.modelo; });
  T('REG', 'Regulador lineal fijo', 'Regulador tipo 78xx genérico aproximado: IN, GND, OUT.', ['IN', 'GND', 'OUT'],
    { vout: P('Voltaje de salida', 5, 3.3, 24, 'V', { opciones: [3.3, 5, 6, 8, 9, 12, 15, 24] }), caida: P('Caída mínima (dropout)', 2, 0.3, 3, 'V'), imax: P('Corriente máx.', 1.5, 0.1, 5, 'A') },
    function (p) { return fmt(p.vout, 'V'); });
  T('TL431', 'Referencia TL431', 'Referencia shunt ajustable genérica aproximada: K, A, REF.', ['K', 'A', 'REF'],
    { vref: P('Referencia', 2.495, 2.4, 2.6, 'V') }, function () { return 'TL431'; });
  T('NE555', 'Temporizador 555', 'Temporizador 555 genérico aproximado (pines 1 a 8).', ['GND', 'TRIG', 'OUT', 'RST', 'CTRL', 'THR', 'DIS', 'VCC'],
    { tipo: SEL('Versión', 'NE555', ['NE555', 'CMOS']) }, function (p) { return p.tipo === 'CMOS' ? '555 CMOS' : '555'; });
  T('OPTO', 'Optoacoplador', 'LED y fototransistor con relación de transferencia (CTR).', ['A', 'K', 'C', 'E'],
    { ctr: P('CTR', 100, 20, 600, '%') }, function (p) { return 'CTR ' + Math.round(p.ctr) + '%'; });
  T('RLY', 'Relé', 'Bobina y contactos: COM con NO (cerrado al activar) y NC (abierto al activar).', ['B1', 'B2', 'COM', 'NO', 'NC'],
    { rbob: P('Resistencia de bobina', 400, 20, 5000, 'Ω'), vpick: P('Voltaje de cierre', 9, 1, 48, 'V'), vdrop: P('Voltaje de apertura', 1.2, 0.2, 24, 'V') },
    function (p) { return fmt(p.rbob, 'Ω'); });
  T('MOV', 'Varistor (MOV)', 'Protector de sobretensión: conduce fuerte por encima de su voltaje de varistor.', ['A', 'B'],
    { vv: P('Voltaje a 1 mA', 430, 18, 1800, 'V', { log: true }) }, function (p) { return fmt(p.vv, 'V'); });
  T('FUS', 'Fusible', 'Se funde si la corriente excede la nominal durante un tiempo.', ['A', 'B'],
    { imax: P('Corriente nominal', 1, 0.05, 30, 'A', { opciones: [0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 15, 20] }) }, function (p) { return fmt(p.imax, 'A'); });
  T('VM', 'Voltímetro', 'Mide la diferencia de voltaje entre A y B (10 MΩ de entrada).', ['A', 'B'], {}, function () { return 'V'; });
  T('AM', 'Amperímetro', 'Mide la corriente que pasa de A a B (resistencia nula).', ['A', 'B'], {}, function () { return 'A'; });

  function ptsDefecto(t, p) {
    var d = {}, ps = TIPOS[t].p, k;
    for (k in ps) d[k] = ps[k].def;
    if (p) for (k in p) if (p[k] !== undefined) d[k] = p[k];
    return d;
  }

  /* ---------------- ondas ---------------- */
  function onda(p, t) {
    var a = +p.amp || 0, off = +p.offset || 0, f = +p.f || 1, fs = (+p.fase || 0) / 360;
    if (p.forma === 'seno') return off + a * Math.sin(2 * Math.PI * (f * t + fs));
    if (p.forma === 'cuadrada' || p.forma === 'pulso') {
      var x = (((f * t + fs) % 1) + 1) % 1, d = Math.min(0.99, Math.max(0.01, (+p.duty || 50) / 100)), r = Math.min(0.004, 0.2 * d, 0.2 * (1 - d));
      var lo = p.forma === 'cuadrada' ? off - a : off, hi = off + a, k;
      if (x < r) k = x / r; else if (x < d) k = 1; else if (x < d + r) k = 1 - (x - d) / r; else k = 0;
      return lo + (hi - lo) * k;
    }
    if (p.forma === 'triangular') {
      var y = (((f * t + fs) % 1) + 1) % 1;
      return off + a * (y < 0.5 ? -1 + 4 * y : 3 - 4 * y);
    }
    return a;
  }

  function pnjlim(vn, vo, vt, vc) {
    if (vn > vc && Math.abs(vn - vo) > 2 * vt) {
      if (vo > 0) { var arg = (vn - vo) / vt; vn = arg > 0 ? vo + vt * (2 + Math.log(arg - 2)) : vo - vt * (2 + Math.log(2 - arg)); }
      else vn = vt * Math.log(vn / vt);
    }
    return vn;
  }
  function vcrit(vt, Is) { return Math.max(vt * Math.log(vt / (Math.SQRT2 * Is)), 2 * vt); }
  function ex(x) { return Math.exp(x > 80 ? 80 : x); }

  /* parámetros de diodos genéricos (aproximados) */
  var MODD = { 'señal': { Is: 2.5e-9, n: 1.75, rs: 0.6 }, 'rectificador': { Is: 7e-9, n: 1.8, rs: 0.04 }, 'schottky': { Is: 1e-6, n: 1.1, rs: 0.03 } };
  var VFLED = { rojo: 1.85, amarillo: 2.0, verde: 2.1, azul: 3.0, blanco: 3.1 };

  /* ============================== MOTOR ============================== */
  var DEF = {};   // expansores por tipo (los define este archivo y sim_ics.js)

  function crear(net, opts) {
    opts = opts || {};
    var S = { t: 0, v: null, i: {}, nodos: 0, avisos: [], version: 0, beNext: true, parts: {}, prims: [], nl: [], eventos: [], vigs: [], alertasMap: {}, dtUlt: 0 };
    var nExt = 1;
    net.elementos.forEach(function (e) { e.n.forEach(function (n) { if (n + 1 > nExt) nExt = n + 1; }); });
    var nTot = nExt, nBr = 0;
    S.nodos = nExt;

    var cx = {
      S: S,
      nodo: function () { return nTot++; },
      rama: function () { return nBr++; },
      R: function (a, b, ohm) { var r = { a: a, b: b, g: 0, set: function (o) { this.g = 1 / Math.max(o, 1e-9); } }; r.set(ohm === undefined ? 1 : ohm); r.est = function (sys) { sys.g(this.a, this.b, this.g); }; S.prims.push(r); return r; },
      C: function (a, b, F, v0) {
        var c = { a: a, b: b, C: F, v0: v0, vp: 0, ip: 0, geq: 0, ieq: 0 };
        c.est = function (sys, m) { if (m.dc) return; this.geq = m.alpha * this.C; this.ieq = this.geq * this.vp + (m.trap ? this.ip : 0); sys.g(this.a, this.b, this.geq); sys.inj(this.a, this.ieq); sys.inj(this.b, -this.ieq); };
        c.commit = function (m, vn) { var v = vn(this.a) - vn(this.b); this.ip = this.geq * v - this.ieq; this.vp = v; };
        c.init = function (vn) { var v = vn(this.a) - vn(this.b); this.vp = (this.v0 === null || this.v0 === undefined || this.v0 === '' || isNaN(this.v0)) ? v : +this.v0; this.ip = 0; };
        c.corriente = function () { return this.ip; };
        S.prims.push(c); return c;
      },
      W: function (a, b, r, Lm) {   /* devanados acoplados: a[k], b[k] nodos; r[k] resistencia serie; Lm matriz de inductancias */
        var n = a.length, w = { a: a, b: b, r: r, L: Lm, br: [], lp: [], vlp: [], i: [] };
        for (var k = 0; k < n; k++) { w.br.push(cx.rama()); w.lp.push(0); w.vlp.push(0); w.i.push(0); }
        w.est = function (sys, m) {
          var nn = this.a.length, k, j, rw, al = m.dc ? 0 : m.alpha;
          for (k = 0; k < nn; k++) {
            rw = S.nNod + this.br[k];
            sys.a(rw, this.a[k] - 1, 1); sys.a(rw, this.b[k] - 1, -1); sys.a(this.a[k] - 1, rw, 1); sys.a(this.b[k] - 1, rw, -1);
            for (j = 0; j < nn; j++) sys.a(rw, S.nNod + this.br[j], -(k === j ? this.r[k] : 0) - al * this.L[k][j]);
            if (!m.dc) sys.rhs(rw, -al * this.lp[k] - (m.trap ? this.vlp[k] : 0));
          }
        };
        w.commit = function (m, vn, x) {
          var nn = this.a.length, k, j, l;
          for (k = 0; k < nn; k++) this.i[k] = x[S.nNod + this.br[k]];
          for (k = 0; k < nn; k++) { l = 0; for (j = 0; j < nn; j++) l += this.L[k][j] * this.i[j]; this.vlp[k] = vn(this.a[k]) - vn(this.b[k]) - this.r[k] * this.i[k]; this.lp[k] = l; }
        };
        w.init = function (vn, x) {
          var nn = this.a.length, k, j, l;
          for (k = 0; k < nn; k++) this.i[k] = x[S.nNod + this.br[k]];
          for (k = 0; k < nn; k++) { l = 0; for (j = 0; j < nn; j++) l += this.L[k][j] * this.i[j]; this.lp[k] = l; this.vlp[k] = 0; }
        };
        S.prims.push(w); return w;
      },
      V: function (p, n, fn) {
        var s = { p: p, n: n, fn: fn, br: cx.rama(), i: 0 };
        s.est = function (sys, m) {
          var rw = S.nNod + this.br;
          sys.a(rw, this.p - 1, 1); sys.a(rw, this.n - 1, -1); sys.a(this.p - 1, rw, 1); sys.a(this.n - 1, rw, -1);
          sys.rhs(rw, this.fn(m.dc ? 0 : m.t) * m.scale);
        };
        s.commit = function (m, vn, x) { this.i = x[S.nNod + this.br]; };
        s.init = function (vn, x) { this.i = x[S.nNod + this.br]; };
        S.prims.push(s); return s;
      },
      I: function (p, n, fn) {
        var s = { p: p, n: n, fn: fn, val: 0 };
        s.est = function (sys, m) { this.val = this.fn(m.dc ? 0 : m.t) * m.scale; sys.inj(this.p, this.val); sys.inj(this.n, -this.val); };
        S.prims.push(s); return s;
      },
      /* TH: fuente de Thévenin "comportamental" (valor tomado del paso anterior) entre out y ref */
      TH: function (out, ref, R, fn) {
        var s = { out: out, ref: ref, R: R, fn: fn, val: 0, i: 0 };
        s.est = function (sys) { var g = 1 / this.R; this.val = this.fn(); sys.g(this.out, this.ref, g); sys.inj(this.out, this.val * g); sys.inj(this.ref, -this.val * g); };
        s.corriente = function () { return (S.v[this.out] - S.v[this.ref] - this.val) / this.R; };   /* entra al dispositivo por out */
        S.prims.push(s); return s;
      },
      /* NL: elemento no lineal. nodes: nodos de los terminales; jn: uniones [[ta,tb],...] (u = v[ta]-v[tb]);
         f(u) -> {I:[...corriente que SALE de cada terminal hacia el dispositivo], dI:[terminal][unión]}; lim[m](u,uAnt)->u limitado */
      NL: function (nodes, jn, f, lim) {
        var e = { nodes: nodes, jn: jn, f: f, lim: lim || [], u: new Float64Array(jn.length), uc: new Float64Array(jn.length), I: null };
        e.est = function (sys, m, vn) {
          var nm = this.jn.length, k, j, u0 = this.u, un, r;
          for (j = 0; j < nm; j++) {
            un = vn(this.nodes[this.jn[j][0]]) - vn(this.nodes[this.jn[j][1]]);
            if (this.lim[j]) { var ul = this.lim[j](un, this.uc2 ? u0[j] : this.uc[j]); if (Math.abs(ul - un) > 1e-9 + 1e-9 * Math.abs(un)) S.limitado = true; un = ul; }
            u0[j] = un;
          }
          this.uc2 = true;
          r = this.f(u0); this.I = r.I;
          for (k = 0; k < this.nodes.length; k++) {
            var nk = this.nodes[k], rhs = r.I[k];
            for (j = 0; j < nm; j++) {
              var d = r.dI[k][j]; if (d === 0) continue;
              sys.a(nk - 1, this.nodes[this.jn[j][0]] - 1, d); sys.a(nk - 1, this.nodes[this.jn[j][1]] - 1, -d);
              rhs -= d * u0[j];
            }
            sys.rhs(nk - 1, -rhs);
          }
          for (j = 0; j < nm; j++) sys.g(this.nodes[this.jn[j][0]], this.nodes[this.jn[j][1]], GMIN);
        };
        e.commit = function () { for (var j = 0; j < this.u.length; j++) this.uc[j] = this.u[j]; this.uc2 = false; };
        e.init = e.commit;
        e.ref = function () { return this.f(this.uc).I; };
        S.prims.push(e); S.nl.push(e); return e;
      },
      EV: function (fn) { S.eventos.push(fn); },
      VIG: function (fn) { S.vigs.push(fn); },
      alerta: function (id, clave, nivel, texto, valor) {
        var a = S.alertasMap[id + '|' + clave];
        if (!a || valor > a.valor) S.alertasMap[id + '|' + clave] = { id: id, nivel: nivel, texto: texto, valor: valor };
      },
      /* diodo con resistencia serie opcional: devuelve {pines: función de corriente} */
      diodo: function (a, k, q) {
        var rs = q.rs, ia = a, nl;
        if (rs > 1e-6) { ia = cx.nodo(); cx.R(a, ia, rs); }
        var vc = vcrit(q.n * VT, q.Is);
        nl = cx.NL([ia, k], [[0, 1]], function (u) {
          var e = ex(u[0] / (q.n * VT)), id = q.Is * (e - 1), gd = q.Is * e / (q.n * VT), ib = 0, gb = 0;
          if (q.vz) { var eb = ex(-(u[0] + q.vz) / (q.nz * VT)); ib = -q.ibv * eb; gb = q.ibv * eb / (q.nz * VT); }
          var I = id + ib, G = gd + gb;
          return { I: [I, -I], dI: [[G], [-G]] };
        }, [function (u, uo) {
          if (q.vz && u < -q.vz * 0.5) return -(pnjlim(-(u + q.vz), -(uo + q.vz), q.nz * VT, vcrit(q.nz * VT, q.ibv * 1e-3)) + q.vz);
          return pnjlim(u, uo, q.n * VT, vc);
        }]);
        nl.q = q;
        return nl;
      }
    };
    S.cx = cx;

    /* ----- expandir las partes en primitivas ----- */
    net.elementos.forEach(function (e) {
      var d = DEF[e.t];
      if (!d) { S.avisos.push('Tipo desconocido: ' + e.t); return; }
      var pt = { id: e.id, t: e.t, n: e.n.slice(), p: ptsDefecto(e.t, e.p) };
      var r = d(pt, cx);
      pt.conf = r.conf || function () {}; pt.pines = r.pines; pt.estado = r.estado || function () { return {}; };
      pt.conf();
      S.parts[e.id] = pt; S.i[e.id] = new Float64Array(TIPOS[e.t].pines.length);
    });

    /* Referencia de islas flotantes. Un secundario de transformador o una fuente cuyo único camino a tierra pasa por diodos
       (puente rectificador) deja el modo común indeterminado: la matriz queda casi singular (cond ≈ 1e15) y Newton oscila con
       ruido numérico. Se busca, sin contar diodos ni condensadores ni fuentes de corriente, qué nodos no tienen camino a
       tierra y se añade 1 MΩ a tierra en un nodo de cada isla (el negativo de su fuente si lo hay). */
    S.referencias = 0;
    (function () {
      var par = [], q, k;
      for (q = 0; q < nTot; q++) par[q] = q;
      function raiz(x) { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; }
      function une(a, b) { a = raiz(a); b = raiz(b); if (a !== b) par[Math.max(a, b)] = Math.min(a, b); }
      S.prims.forEach(function (p) {
        if (p.nodes) { if (!p.q) for (k = 1; k < p.nodes.length; k++) une(p.nodes[0], p.nodes[k]); }
        else if (Array.isArray(p.a)) { for (k = 0; k < p.a.length; k++) une(p.a[k], p.b[k]); }
        else if (p.out !== undefined) une(p.out, p.ref);
        else if (p.br !== undefined && p.p !== undefined) une(p.p, p.n);
        else if (p.g !== undefined && typeof p.a === 'number') une(p.a, p.b);
      });
      var pref = {}, hecho = {};
      S.prims.forEach(function (p) {
        if (p.br !== undefined && p.p !== undefined && p.n > 0 && p.n < nExt) { var r = raiz(p.n); if (r !== 0 && pref[r] === undefined) pref[r] = p.n; }
      });
      for (q = 1; q < nExt; q++) {
        var r2 = raiz(q);
        if (r2 === 0 || hecho[r2]) continue;
        hecho[r2] = true;
        cx.R(pref[r2] !== undefined ? pref[r2] : q, 0, 1e6);
        S.referencias++;
      }
    })();
    S.nNod = nTot - 1;
    var n = S.nNod + nBr;
    S.n = n; S.nTot = nTot;
    S.x = new Float64Array(n); S.xn = new Float64Array(n);
    S.v = new Float64Array(nTot);
    S.lineal = S.nl.length === 0 && S.eventos.length === 0 && true;
    var A = new Float64Array(n * n), b = new Float64Array(n), LU = new Float64Array(n * n), piv = new Int32Array(n);
    var luKey = '', luOk = false;

    var sys = {
      mat: true,
      g: function (a, bb, g) {
        if (!this.mat) return;
        if (a > 0) A[(a - 1) * n + a - 1] += g;
        if (bb > 0) A[(bb - 1) * n + bb - 1] += g;
        if (a > 0 && bb > 0) { A[(a - 1) * n + bb - 1] -= g; A[(bb - 1) * n + a - 1] -= g; }
      },
      inj: function (node, val) { if (node > 0) b[node - 1] += val; },
      a: function (i, j, v) { if (this.mat && i >= 0 && j >= 0) A[i * n + j] += v; },
      rhs: function (i, v) { if (i >= 0) b[i] += v; }
    };
    function vnx(x) { return function (node) { return node > 0 ? x[node - 1] : 0; }; }

    var nzc = new Int32Array(n);
    function factorizar() {
      var i, j, k, p, mx, t, r, nk, kn, in_, c;
      LU.set(A);
      for (k = 0; k < n; k++) {
        kn = k * n; p = k; mx = Math.abs(LU[kn + k]);
        for (i = k + 1; i < n; i++) { t = Math.abs(LU[i * n + k]); if (t > mx) { mx = t; p = i; } }
        piv[k] = p;
        if (p !== k) { var pn = p * n; for (j = 0; j < n; j++) { t = LU[kn + j]; LU[kn + j] = LU[pn + j]; LU[pn + j] = t; } }
        if (mx < 1e-30) { LU[kn + k] = 1e-12; S.singular = true; }
        r = LU[kn + k];
        nk = 0; for (j = k + 1; j < n; j++) if (LU[kn + j] !== 0) nzc[nk++] = j;   /* la matriz es muy rala: solo se actualizan columnas no nulas */
        for (i = k + 1; i < n; i++) {
          in_ = i * n; t = LU[in_ + k];
          if (t === 0) continue;
          t /= r; LU[in_ + k] = t;
          for (c = 0; c < nk; c++) { j = nzc[c]; LU[in_ + j] -= t * LU[kn + j]; }
        }
      }
    }
    function resolverLU(out) {
      var i, j, k, t;
      for (i = 0; i < n; i++) out[i] = b[i];
      for (k = 0; k < n; k++) { var p = piv[k]; if (p !== k) { t = out[k]; out[k] = out[p]; out[p] = t; } }
      for (k = 0; k < n; k++) for (i = k + 1; i < n; i++) out[i] -= LU[i * n + k] * out[k];
      for (i = n - 1; i >= 0; i--) { t = out[i]; for (j = i + 1; j < n; j++) t -= LU[i * n + j] * out[j]; out[i] = t / LU[i * n + i]; }
    }

    function ensamblar(m, x, soloB) {
      var i, vn = vnx(x);
      if (!soloB) A.fill(0);
      b.fill(0);
      sys.mat = !soloB;
      if (!soloB) for (i = 1; i < nTot; i++) sys.g(i, 0, GMIN + m.gs);
      for (i = 0; i < S.prims.length; i++) S.prims[i].est(sys, m, vn);
      sys.mat = true;
    }

    function newton(m, maxIt) {
      var x = S.x, xn = S.xn, it, i, conv, d, lim;
      var cache = S.lineal;
      for (it = 0; it < maxIt; it++) {
        S.limitado = false;
        if (cache) {
          var key = (m.dc ? 'd' : 'a' + m.alpha + (m.trap ? 't' : 'b')) + '|' + m.gs + '|' + S.version;
          if (luOk && key === luKey) ensamblar(m, x, true);
          else { ensamblar(m, x, false); factorizar(); luKey = key; luOk = true; }
        } else { ensamblar(m, x, false); factorizar(); luOk = false; }
        resolverLU(xn);
        conv = !S.limitado;
        for (i = 0; i < n; i++) {
          if (!isFinite(xn[i])) return { ok: false, iter: it };
          d = Math.abs(xn[i] - x[i]); lim = (i < S.nNod ? 2e-6 : 1e-11) + 1e-4 * Math.max(Math.abs(xn[i]), Math.abs(x[i]));   /* tolerancias tipo SPICE (vntol 1 µV, reltol 1e-3) pero 10× más estrictas */
          if (d > lim) conv = false;
        }
        x.set(xn);
        S.itTot = (S.itTot || 0) + 1; if (cache || conv) return { ok: true, iter: it + 1 };
      }
      return { ok: false, iter: maxIt };
    }

    function volcar() {
      S.v[0] = 0;
      for (var i = 1; i < nTot; i++) S.v[i] = S.x[i - 1];
    }
    function salidas() {
      volcar();
      for (var id in S.parts) { var pt = S.parts[id]; pt.pines(S.i[id]); }
    }

    var MODO0 = function () { return { dc: true, t: 0, dt: 0, alpha: 0, trap: false, scale: 1, gs: 0 }; };

    S.dc = function () {
      var m = MODO0(), r, i, avisos = [];
      S.singular = false; luOk = false;
      S.eventos.forEach(function (ev) { if (ev.init) ev.init(); });
      S.nl.forEach(function (e) { e.u.fill(0); e.uc.fill(0); e.uc2 = false; });
      S.x.fill(0);
      r = newton(m, 150);
      if (!r.ok) {   /* ayuda 1: gmin-stepping */
        S.x.fill(0); var gs = [1e-2, 1e-3, 1e-4, 1e-5, 1e-6, 1e-7, 1e-8, 1e-9, 1e-10, 1e-11, 0], okg = true;
        for (i = 0; i < gs.length; i++) { m.gs = gs[i]; r = newton(m, 150); if (!r.ok) { okg = false; break; } }
        if (!okg) {   /* ayuda 2: source-stepping */
          S.x.fill(0); m.gs = 0; var okS = true;
          for (i = 1; i <= 20; i++) { m.scale = i / 20; r = newton(m, 150); if (!r.ok) { okS = false; break; } }
          r.ok = okS; m.scale = 1;
        } else r.ok = true;
      }
      S.t = 0; volcar();
      /* estados discretos (relé, 555, …): se evalúan sobre el punto de operación y se vuelve a resolver si cambian */
      if (r.ok && S.eventos.length) {
        for (i = 0; i < 8; i++) {
          var camb = false; volcar();
          S.eventos.forEach(function (ev) { if (ev(0)) camb = true; });
          if (!camb) break;
          S.version++; luOk = false; m.gs = 0; m.scale = 1;
          var r2 = newton(m, 150); if (!r2.ok) break;
        }
        volcar();
      }
      S.prims.forEach(function (p) { if (p.init) p.init(vnx(S.x), S.x); });
      S.alertasMap = {};
      S.beNext = true;
      if (S.singular) avisos.push('El circuito tiene partes sin referencia o conexiones flotantes.');
      salidas();
      if (!r.ok) avisos.push('El punto de operación no convergió.');
      S.avisos = avisos.concat(S.avisosTopologia || []);
      S.dcOk = r.ok;
      return { ok: r.ok, iter: r.iter, avisos: S.avisos };
    };

    S.reiniciar = function () {
      var r = S.dc();
      if (opts.inicio === 'cero') { S.x.fill(0); volcar(); S.prims.forEach(function (p) { if (p.init) p.init(vnx(S.x), S.x); }); salidas(); }
      return r;
    };

    function intentar(dt, be) {
      var m = { dc: false, t: S.t + dt, dt: dt, alpha: be ? 1 / dt : 2 / dt, trap: !be, scale: 1, gs: 0 };
      var xs = S.x.slice(), r;
      S.nl.forEach(function (e) { e.uc2 = false; });
      r = newton(m, 60);
      if (!r.ok) { S.x.set(xs); return { ok: false }; }
      volcar();
      var vn = vnx(S.x), i;
      for (i = 0; i < S.prims.length; i++) if (S.prims[i].commit) S.prims[i].commit(m, vn, S.x);
      S.t = m.t;
      var cambio = false;
      for (i = 0; i < S.eventos.length; i++) if (S.eventos[i](dt)) cambio = true;
      if (cambio) { S.version++; luOk = false; }
      for (i = 0; i < S.vigs.length; i++) S.vigs[i](dt);
      return { ok: true, cambio: cambio };
    }
    var presupuesto = 0;   /* reintentos permitidos por paso: evita que un fallo persistente congele la interfaz (2^8 subpasos) */
    function avanzar(dt, prof) {
      var r = intentar(dt, S.beNext);
      if (!r.ok) {
        if (prof >= 8 || --presupuesto < 0) { S.fallo = true; return false; }
        var a = avanzar(dt / 2, prof + 1), c = avanzar(dt / 2, prof + 1);
        return a && c;
      }
      S.beNext = r.cambio;
      return true;
    }
    S.paso = function (dt) {
      if (!(dt > 0)) return true;
      presupuesto = 48;
      var ok = avanzar(dt, 0);
      salidas();
      return ok;
    };
    S.correr = function (tfin, o) {
      o = o || {};
      var dt = o.dt || tfin / 2000, pasos = Math.max(1, Math.round(tfin / dt)), maxP = o.maxPuntos || 4000, cada = o.cada || Math.max(1, Math.ceil(pasos / maxP));
      var res = { t: [], v: [], i: {} }, k, id, j;
      for (j = 0; j < nTot; j++) res.v.push([]);
      for (id in S.parts) res.i[id] = S.parts[id].pines.length === undefined ? [] : [];
      for (id in S.parts) res.i[id] = [];
      function reg() { res.t.push(S.t); for (var q = 0; q < nTot; q++) res.v[q].push(S.v[q]); for (var id2 in S.parts) res.i[id2].push(Array.prototype.slice.call(S.i[id2])); }
      reg();
      for (k = 1; k <= pasos; k++) { S.paso(dt); if (k % cada === 0 || k === pasos) reg(); if (S.fallo) break; }
      return res;
    };
    S.setParam = function (id, clave, valor) {
      var pt = S.parts[id]; if (!pt) return false;
      pt.p[clave] = valor; pt.conf(); S.version++; luOk = false; return true;
    };
    S.potencia = function (id) {
      var pt = S.parts[id]; if (!pt) return 0;
      var o = S.i[id], p = 0, k, nodes = pt.n;
      for (k = 0; k < nodes.length; k++) p += (nodes[k] > 0 ? S.v[nodes[k]] : 0) * o[k];
      return p;
    };
    S.dump = function () { return { A: Array.from(A), b: Array.from(b), n: n }; };
    S.estado = function (id) { var pt = S.parts[id]; return pt ? pt.estado() : {}; };
    S.alertas = function () {
      var out = [], k;
      for (k in S.alertasMap) out.push(S.alertasMap[k]);
      out.sort(function (a, b) { return (a.nivel === b.nivel ? 0 : a.nivel === 'peligro' ? -1 : 1); });
      return out;
    };
    S.reiniciar();
    return S;
  }

  /* ---- vigilancia de límites (potencia con media móvil ~10 ms) ---- */
  function vigPotencia(cx, id, nombre, getP, pmax, getV) {
    var ema = 0;
    cx.VIG(function (dt) {
      var p = getP();
      ema += (p - ema) * Math.min(1, dt / 0.01);
      if (ema > pmax) cx.alerta(id, 'P', ema > 1.5 * pmax ? 'peligro' : 'aviso', nombre + ' disipa ' + fmt(ema, 'W') + ' (máx. ' + fmt(pmax, 'W') + ')' + (ema > 1.5 * pmax ? ': se sobrecalentaría' : ''), ema);
    });
  }
  /* Diodos rectificadores: el límite nominal es de corriente MEDIA (ventana ≈ 20 ms). Los picos repetitivos de carga del filtro pueden
     ser varias veces mayores; el pico no repetitivo admisible (IFSM) es ≈ 30 × la corriente nominal. */
  function vigCorrienteMedia(cx, id, nombre, getI, imax, verbo, claveSufijo) {
    var ema = 0, suf = claveSufijo || '';
    cx.VIG(function (dt) {
      var i = Math.abs(getI());
      ema += (i - ema) * Math.min(1, dt / 0.02);
      if (i > 30 * imax) cx.alerta(id, 'Ip' + suf, 'peligro', nombre + ' ' + verbo + ' un pico de ' + fmt(i, 'A') + ' (límite no repetitivo ≈ ' + fmt(30 * imax, 'A') + '): se quemaría', i);
      if (ema > imax) cx.alerta(id, 'I' + suf, ema > 1.5 * imax ? 'peligro' : 'aviso', nombre + ' ' + verbo + ' ' + fmt(ema, 'A') + ' de media (máx. ' + fmt(imax, 'A') + ')' + (ema > 1.5 * imax ? ': se quemaría' : ''), ema);
    });
  }
  function vigLimite(cx, id, nombre, clave, getX, xmax, unidad, texto) {
    cx.VIG(function () {
      var x = Math.abs(getX());
      if (x > xmax) cx.alerta(id, clave, x > 1.5 * xmax ? 'peligro' : 'aviso', nombre + ' ' + texto + ' ' + fmt(x, unidad) + ' (máx. ' + fmt(xmax, unidad) + ')' + (x > 1.5 * xmax ? ': se dañaría' : ''), x);
    });
  }

  /* ============================ expansores ============================ */
  DEF.R = function (pt, cx) {
    var r = cx.R(pt.n[0], pt.n[1], 1), S = cx.S;
    vigPotencia(cx, pt.id, pt.id, function () { var d = S.v[pt.n[0]] - S.v[pt.n[1]]; return d * d * r.g; }, 1e99, null);
    var pmaxVar = 0.25;
    cx.VIG(function (dt) { /* se sustituye abajo */ });
    S.vigs.pop(); S.vigs.pop();
    var ema = 0;
    cx.VIG(function (dt) {
      var d = S.v[pt.n[0]] - S.v[pt.n[1]], p = d * d * r.g;
      ema += (p - ema) * Math.min(1, dt / 0.01);
      var pm = pt.p.pot;
      if (ema > pm) cx.alerta(pt.id, 'P', ema > 1.5 * pm ? 'peligro' : 'aviso', pt.id + ' disipa ' + fmt(ema, 'W') + ' (máx. ' + fmt(pm, 'W') + ')' + (ema > 1.5 * pm ? ': se quemaría' : ''), ema);
    });
    return { conf: function () { r.set(pt.p.ohm); }, pines: function (o) { var i = (S.v[pt.n[0]] - S.v[pt.n[1]]) * r.g; o[0] = i; o[1] = -i; } };
  };
  DEF.POT = function (pt, cx) {
    var S = cx.S, r1 = cx.R(pt.n[0], pt.n[1], 1), r2 = cx.R(pt.n[1], pt.n[2], 1);
    return {
      conf: function () { var p = Math.min(1, Math.max(0, +pt.p.pos)); r1.set(Math.max(pt.p.ohm * p, 1e-3)); r2.set(Math.max(pt.p.ohm * (1 - p), 1e-3)); },
      pines: function (o) { var a = (S.v[pt.n[0]] - S.v[pt.n[1]]) * r1.g, c = (S.v[pt.n[2]] - S.v[pt.n[1]]) * r2.g; o[0] = a; o[2] = c; o[1] = -(a + c); }
    };
  };
  DEF.NTC = function (pt, cx) {
    var S = cx.S, r = cx.R(pt.n[0], pt.n[1], 1);
    return {
      conf: function () { var T = pt.p.temp + 273.15; r.set(pt.p.r25 * Math.exp(pt.p.beta * (1 / T - 1 / 298.15))); },
      pines: function (o) { var i = (S.v[pt.n[0]] - S.v[pt.n[1]]) * r.g; o[0] = i; o[1] = -i; }
    };
  };
  DEF.C = function (pt, cx) {
    var S = cx.S, a = pt.n[0], b = pt.n[1], x = b, c, re = null;
    if (pt.p.esr > 1e-6 || true) { x = cx.nodo(); re = cx.R(a, x, 1); }
    c = cx.C(x, b, 1e-6, null);
    cx.VIG(function () {
      var v = Math.abs(S.v[x] - S.v[b]), vm = pt.p.vmax;
      if (v > vm) cx.alerta(pt.id, 'V', v > 1.3 * vm ? 'peligro' : 'aviso', pt.id + ' soporta ' + fmt(v, 'V') + ' (máx. ' + fmt(vm, 'V') + ')' + (v > 1.3 * vm ? ': reventaría' : ''), v);
      if (pt.p.polar && S.v[x] - S.v[b] < -0.7) cx.alerta(pt.id, 'pol', 'peligro', pt.id + ' (polarizado) está al revés: ' + fmt(S.v[x] - S.v[b], 'V'), -(S.v[x] - S.v[b]));
    });
    return {
      conf: function () { re.set(Math.max(pt.p.esr, 1e-4)); c.C = pt.p.f; c.v0 = pt.p.v0; },
      pines: function (o) { var i = (S.v[a] - S.v[x]) * re.g; o[0] = i; o[1] = -i; },
      estado: function () { return { v: S.v[x] - S.v[b] }; }
    };
  };
  DEF.L = function (pt, cx) {
    var S = cx.S, w = cx.W([pt.n[0]], [pt.n[1]], [0.1], [[1e-3]]);
    cx.VIG(function () { var i = Math.abs(w.i[0]); if (i > pt.p.imax) cx.alerta(pt.id, 'I', i > 1.5 * pt.p.imax ? 'peligro' : 'aviso', pt.id + ' conduce ' + fmt(i, 'A') + ' (máx. ' + fmt(pt.p.imax, 'A') + '): se saturaría o sobrecalentaría', i); });
    return { conf: function () { w.r[0] = pt.p.rs; w.L[0][0] = Math.max(pt.p.h, 1e-12); }, pines: function (o) { o[0] = w.i[0]; o[1] = -w.i[0]; } };
  };
  function fuenteV(pt, cx, valor) {
    var S = cx.S, p = pt.n[0], n = pt.n[1], pp = p, rr = null;
    var conRint = true;
    pp = cx.nodo(); rr = cx.R(p, pp, 1);
    var vs = cx.V(pp, n, function (t) { return valor(t); });
    return { vs: vs, rr: rr, pines: function (o) { var i = (S.v[p] - S.v[pp]) * rr.g; o[0] = i; o[1] = -i; } };
  }
  DEF.V = function (pt, cx) {
    var f = fuenteV(pt, cx, function (t) { return onda(pt.p, t); });
    return { conf: function () { f.rr.set(Math.max(pt.p.rint, 1e-6)); }, pines: f.pines, estado: function () { return { v: onda(pt.p, cx.S.t) }; } };
  };
  DEF.BAT = function (pt, cx) {
    var f = fuenteV(pt, cx, function () { return pt.p.v; });
    return { conf: function () { f.rr.set(Math.max(pt.p.rint, 1e-6)); }, pines: f.pines };
  };
  DEF.I = function (pt, cx) {
    var S = cx.S;
    var s = cx.I(pt.n[0], pt.n[1], function () { return pt.p.i; });
    return { pines: function (o) { o[0] = -s.val; o[1] = s.val; } };
  };
  DEF.AM = function (pt, cx) {
    var S = cx.S, s = cx.V(pt.n[0], pt.n[1], function () { return 0; });
    return { pines: function (o) { o[0] = s.i; o[1] = -s.i; } };
  };
  DEF.VM = function (pt, cx) {
    var S = cx.S, r = cx.R(pt.n[0], pt.n[1], 1e7);
    return { pines: function (o) { var i = (S.v[pt.n[0]] - S.v[pt.n[1]]) * r.g; o[0] = i; o[1] = -i; }, estado: function () { return { v: S.v[pt.n[0]] - S.v[pt.n[1]] }; } };
  };
  DEF.SW = function (pt, cx) {
    var S = cx.S, r = cx.R(pt.n[0], pt.n[1], 1);
    return {
      conf: function () { r.set(pt.p.cerrado ? pt.p.ron : pt.p.roff); },
      pines: function (o) { var i = (S.v[pt.n[0]] - S.v[pt.n[1]]) * r.g; o[0] = i; o[1] = -i; },
      estado: function () { return { cerrado: !!pt.p.cerrado }; }
    };
  };
  DEF.D = function (pt, cx) {
    var S = cx.S, q = { Is: 1e-9, n: 1.8, rs: 0.04 }, d = cx.diodo(pt.n[0], pt.n[1], q);
    vigCorrienteMedia(cx, pt.id, pt.id, function () { return d.ref()[0]; }, pt.p.imax, 'conduce');
    return {
      conf: function () { var m = MODD[pt.p.modelo] || MODD['rectificador']; q.Is = m.Is; q.n = m.n; },
      pines: function (o) { var i = d.ref()[0]; o[0] = i; o[1] = -i; }
    };
  };
  DEF.DZ = function (pt, cx) {
    var S = cx.S, q = { Is: 7e-9, n: 1.8, rs: 0.04, vz: 5.1, nz: 1, ibv: 0.005 }, d = cx.diodo(pt.n[0], pt.n[1], q);
    cx.VIG(function () { var u = d.uc[0], i = d.ref()[0], p = Math.max(0, -i) * Math.max(0, -u); if (p > pt.p.pmax) cx.alerta(pt.id, 'P', p > 1.5 * pt.p.pmax ? 'peligro' : 'aviso', pt.id + ' disipa ' + fmt(p, 'W') + ' (máx. ' + fmt(pt.p.pmax, 'W') + ')' + (p > 1.5 * pt.p.pmax ? ': se quemaría' : ''), p); });
    return {
      conf: function () { q.vz = pt.p.vz; q.nz = Math.max(0.05, pt.p.rz * q.ibv / VT); },
      pines: function (o) { var i = d.ref()[0]; o[0] = i; o[1] = -i; }
    };
  };
  DEF.LED = function (pt, cx) {
    var S = cx.S, q = { Is: 1e-18, n: 2, rs: 3 }, d = cx.diodo(pt.n[0], pt.n[1], q), br = 0;
    cx.VIG(function () { var i = Math.max(0, d.ref()[0]); if (i > pt.p.imax) cx.alerta(pt.id, 'I', i > 1.5 * pt.p.imax ? 'peligro' : 'aviso', pt.id + ' recibe ' + fmt(i, 'A') + ' (máx. ' + fmt(pt.p.imax, 'A') + ')' + (i > 1.5 * pt.p.imax ? ': se quemaría' : ''), i); });
    return {
      conf: function () { var vf = VFLED[pt.p.color] || 2; q.n = 2; q.Is = 0.01 / (Math.exp(vf / (q.n * VT)) - 1); },
      pines: function (o) { var i = d.ref()[0]; o[0] = i; o[1] = -i; },
      estado: function () { var i = Math.max(0, d.ref()[0]); return { brillo: Math.min(1, Math.sqrt(i / Math.max(pt.p.imax, 1e-6))), i: i }; }
    };
  };
  DEF.Q = function (pt, cx) {
    var S = cx.S, qq = { s: 1, is: 1e-14, bf: 100, br: 2, vaf: 100 };
    var vcb = vcrit(VT, 1e-14);
    var e = cx.NL([pt.n[0], pt.n[1], pt.n[2]], [[1, 2], [1, 0]], function (u) {
      var s = qq.s, ue1 = s * u[0], ue2 = s * u[1], Is = qq.is;
      var e1 = ex(ue1 / VT), e2 = ex(ue2 / VT), If = Is * (e1 - 1), Ir = Is * (e2 - 1), gf = Is * e1 / VT, gr = Is * e2 / VT;
      var f = 1 - ue2 / qq.vaf, df = -1 / qq.vaf; if (f < 0.1) { f = 0.1; df = 0; }
      var Ic = (If - Ir) * f - Ir / qq.br, Ib = If / qq.bf + Ir / qq.br;
      var c1 = gf * f, c2 = -gr * f + (If - Ir) * df - gr / qq.br, b1 = gf / qq.bf, b2 = gr / qq.br;
      return { I: [s * Ic, s * Ib, -s * (Ic + Ib)], dI: [[c1, c2], [b1, b2], [-(c1 + b1), -(c2 + b2)]] };
    }, [function (u, uo) { return qq.s * pnjlim(qq.s * u, qq.s * uo, VT, vcb); }, function (u, uo) { return qq.s * pnjlim(qq.s * u, qq.s * uo, VT, vcb); }]);
    cx.VIG(function () {
      var I = e.ref(), ic = Math.abs(I[0]), vce = Math.abs(S.v[pt.n[0]] - S.v[pt.n[2]]), p = Math.abs(I[0] * (S.v[pt.n[0]] - S.v[pt.n[2]]) + I[1] * (S.v[pt.n[1]] - S.v[pt.n[2]]));
      if (ic > pt.p.icmax) cx.alerta(pt.id, 'I', ic > 1.5 * pt.p.icmax ? 'peligro' : 'aviso', pt.id + ' conduce ' + fmt(ic, 'A') + ' de colector (máx. ' + fmt(pt.p.icmax, 'A') + ')', ic);
      if (p > pt.p.pmax) cx.alerta(pt.id, 'P', p > 1.5 * pt.p.pmax ? 'peligro' : 'aviso', pt.id + ' disipa ' + fmt(p, 'W') + ' (máx. ' + fmt(pt.p.pmax, 'W') + ')' + (p > 1.5 * pt.p.pmax ? ': se quemaría' : ''), p);
    });
    return {
      conf: function () { qq.s = pt.p.tipo === 'PNP' ? -1 : 1; qq.is = pt.p.is; qq.bf = pt.p.bf; qq.vaf = pt.p.vaf; },
      pines: function (o) { var I = e.ref(); o[0] = I[0]; o[1] = I[1]; o[2] = I[2]; },
      estado: function () { var I = e.ref(); return { ic: I[0], ib: I[1] }; }
    };
  };
  DEF.M = function (pt, cx) {
    var S = cx.S, mm = { s: 1, vth: 3, kp: 2, lam: 0.01 };
    function ids(vgs, vds) {
      var vov = vgs - mm.vth, sm = 0.05, ev = ex(vov / sm), vs = sm * Math.log(1 + ev), dv = ev / (1 + ev);
      if (vs < 1e-12) return [0, 0, 0];
      var l = 1 + mm.lam * vds, id, gm, gds;
      if (vds < vs) { var q = vs * vds - vds * vds / 2; id = mm.kp * q * l; gm = mm.kp * vds * l * dv; gds = mm.kp * (vs - vds) * l + mm.kp * q * mm.lam; }
      else { id = mm.kp / 2 * vs * vs * l; gm = mm.kp * vs * l * dv; gds = mm.kp / 2 * vs * vs * mm.lam; }
      return [id, gm, gds];
    }
    var e = cx.NL([pt.n[0], pt.n[1], pt.n[2]], [[1, 2], [0, 2]], function (u) {
      var s = mm.s, vgs = s * u[0], vds = s * u[1], r, Id, dIdvgs, dIdvds;
      if (vds >= 0) { r = ids(vgs, vds); Id = r[0]; dIdvgs = r[1]; dIdvds = r[2]; }
      else { r = ids(vgs - vds, -vds); Id = -r[0]; dIdvgs = -r[1]; dIdvds = r[1] + r[2]; }
      Id += 1e-9 * vds; dIdvds += 1e-9;
      return { I: [s * Id, 0, -s * Id], dI: [[dIdvgs, dIdvds], [0, 0], [-dIdvgs, -dIdvds]] };
    }, [function (u, uo) { var d = u - uo; return Math.abs(d) > 2 ? uo + (d > 0 ? 2 : -2) : u; }, function (u, uo) { var d = u - uo; return Math.abs(d) > 4 ? uo + (d > 0 ? 4 : -4) : u; }]);
    var qb = { Is: 7e-9, n: 1.8, rs: 0 }, bd = cx.diodo(pt.n[2], pt.n[0], qb), bdP = null;   /* cuerpo (canal N): ánodo S, cátodo D */
    var bdP2 = cx.diodo(pt.n[0], pt.n[2], { Is: 7e-9, n: 1.8, rs: 0 });                          /* canal P: ánodo D, cátodo S */
    cx.VIG(function () {
      var I = e.ref(), id = Math.abs(I[0]), vds = Math.abs(S.v[pt.n[0]] - S.v[pt.n[2]]), vgs = Math.abs(S.v[pt.n[1]] - S.v[pt.n[2]]), p = id * vds;
      if (id > pt.p.idmax) cx.alerta(pt.id, 'I', id > 1.5 * pt.p.idmax ? 'peligro' : 'aviso', pt.id + ' conduce ' + fmt(id, 'A') + ' (máx. ' + fmt(pt.p.idmax, 'A') + ')', id);
      if (p > pt.p.pmax) cx.alerta(pt.id, 'P', p > 1.5 * pt.p.pmax ? 'peligro' : 'aviso', pt.id + ' disipa ' + fmt(p, 'W') + ' (máx. ' + fmt(pt.p.pmax, 'W') + ')' + (p > 1.5 * pt.p.pmax ? ': se quemaría' : ''), p);
      if (vgs > 20) cx.alerta(pt.id, 'G', 'peligro', pt.id + ': voltaje de compuerta ' + fmt(vgs, 'V') + ' (máx. 20 V): perforaría la compuerta', vgs);
    });
    return {
      conf: function () {
        mm.s = pt.p.tipo === 'P' ? -1 : 1; mm.vth = pt.p.vth; mm.kp = pt.p.kp;
        bd.q.Is = mm.s === 1 ? 7e-9 : 0; bdP2.q.Is = mm.s === -1 ? 7e-9 : 0;
      },
      pines: function (o) {
        var I = e.ref(), ib = mm.s === 1 ? bd.ref()[0] : bdP2.ref()[0];
        var idb = mm.s === 1 ? -ib : ib;   /* corriente del diodo de cuerpo contada hacia D */
        o[0] = I[0] + idb; o[1] = 0; o[2] = I[2] - idb;
      },
      estado: function () { var I = e.ref(); return { id: I[0] }; }
    };
  };
  DEF.OA = function (pt, cx) {
    var S = cx.S, oo = { g: 1e5, m: 1.5, Rout: 50, Rq: 10000, gin: 1e-9 };
    var e = cx.NL([pt.n[0], pt.n[1], pt.n[2], pt.n[3], pt.n[4]], [[0, 1], [3, 4], [2, 4]], function (u) {
      var u0 = u[0], u1 = u[1], u2 = u[2], vlo = oo.m, vhi = u1 - oo.m, span = Math.max((vhi - vlo) / 2, 1e-3);
      var x = oo.g * u0 / span; if (x > 30) x = 30; if (x < -30) x = -30;
      var th = Math.tanh(x), sech2 = 1 - th * th;
      var vid = vlo + span * (1 + th);
      var dvd0 = oo.g * sech2, dvdspan = (1 + th) - x * sech2, dvd1 = 0.5 * dvdspan;
      var Iout = (u2 - vid) / oo.Rout, dI0 = -dvd0 / oo.Rout, dI1 = -dvd1 / oo.Rout, dI2 = 1 / oo.Rout;
      var I = [oo.gin * u0, -oo.gin * u0, Iout, u1 / oo.Rq, -u1 / oo.Rq];
      var dI = [[oo.gin, 0, 0], [-oo.gin, 0, 0], [dI0, dI1, dI2], [0, 1 / oo.Rq, 0], [0, -1 / oo.Rq, 0]];
      if (Iout < 0) { I[3] += -Iout; dI[3][0] += -dI0; dI[3][1] += -dI1; dI[3][2] += -dI2; }
      else { I[4] += -Iout; dI[4][0] += -dI0; dI[4][1] += -dI1; dI[4][2] += -dI2; }
      return { I: I, dI: dI };
    }, []);
    return {
      conf: function () { oo.g = pt.p.ganancia; oo.m = pt.p.margen; },
      pines: function (o) { var I = e.ref(); for (var k = 0; k < 5; k++) o[k] = I[k]; }
    };
  };

  var TLSIM = { version: '1.0', TIPOS: TIPOS, DEF: DEF, crear: crear, fmt: fmt, num: num, defecto: ptsDefecto, onda: onda, util: { P: P, SEL: SEL, BOOL: BOOL, vcrit: vcrit, pnjlim: pnjlim, ex: ex, VT: VT, GMIN: GMIN, vigPotencia: vigPotencia, vigCorrienteMedia: vigCorrienteMedia, vigLimite: vigLimite, fuenteV: fuenteV, MODD: MODD, T: T } };
  root.TLSIM = TLSIM;
  if (typeof module !== 'undefined' && module.exports) module.exports = TLSIM;
})(typeof window !== 'undefined' ? window : globalThis);

/* ---- sim_ics ---- */
/* =====================================================================
   MOTOR DE SIMULACIÓN · piezas compuestas y comportamentales (modelos genéricos aproximados):
   PUENTE, TR, REG, TL431, NE555, OPTO, RLY, MOV, FUS
   ===================================================================== */
(function (root) {
  'use strict';
  var S0 = root.TLSIM || (typeof require !== 'undefined' ? require('./sim_core.js') : null);
  var DEF = S0.DEF, U = S0.util, fmt = S0.fmt, VT = U.VT, ex = U.ex;

  /* ---- puente rectificador: 4 diodos ---- */
  DEF.PUENTE = function (pt, cx) {
    var a1 = pt.n[0], a2 = pt.n[1], pos = pt.n[2], neg = pt.n[3];
    var qs = [{ Is: 7e-9, n: 1.8, rs: 0.04 }, { Is: 7e-9, n: 1.8, rs: 0.04 }, { Is: 7e-9, n: 1.8, rs: 0.04 }, { Is: 7e-9, n: 1.8, rs: 0.04 }];
    var d = [cx.diodo(a1, pos, qs[0]), cx.diodo(a2, pos, qs[1]), cx.diodo(neg, a1, qs[2]), cx.diodo(neg, a2, qs[3])];
    for (var kk = 0; kk < 4; kk++) (function (k) { U.vigCorrienteMedia(cx, pt.id, pt.id, function () { return d[k].ref()[0]; }, 2, 'conduce por diodo'); })(kk);
    return {
      conf: function () { var m = U.MODD[pt.p.modelo] || U.MODD['rectificador']; qs.forEach(function (q) { q.Is = m.Is; q.n = m.n; q.rs = m.rs; }); },
      pines: function (o) { var i0 = d[0].ref()[0], i1 = d[1].ref()[0], i2 = d[2].ref()[0], i3 = d[3].ref()[0]; o[0] = i0 - i2; o[1] = i1 - i3; o[2] = -(i0 + i1); o[3] = i2 + i3; }
    };
  };

  /* ---- transformador: dos devanados acoplados ---- */
  DEF.TR = function (pt, cx) {
    var w = cx.W([pt.n[0], pt.n[2]], [pt.n[1], pt.n[3]], [1, 0.1], [[1, 0], [0, 1]]);
    return {
      conf: function () {
        var n = Math.max(pt.p.relacion, 1e-3), L1 = Math.max(pt.p.lp, 1e-6), L2 = L1 / (n * n), k = Math.min(0.999, Math.max(0.3, pt.p.k)), M = k * Math.sqrt(L1 * L2);
        w.L[0][0] = L1; w.L[1][1] = L2; w.L[0][1] = M; w.L[1][0] = M; w.r[0] = pt.p.rp; w.r[1] = pt.p.rs;
      },
      pines: function (o) { o[0] = w.i[0]; o[1] = -w.i[0]; o[2] = w.i[1]; o[3] = -w.i[1]; }
    };
  };

  /* ---- regulador lineal fijo (78xx genérico) ---- */
  DEF.REG = function (pt, cx) {
    var S = cx.S, rr = { vout: 5, cai: 2, imax: 1.5, Rout: 0.05 }, m = 0.05, vtUlt = 5;
    var e = cx.NL([pt.n[0], pt.n[1], pt.n[2]], [[0, 1], [2, 1]], function (u) {
      var uin = u[0], uout = u[1], a = uin - rr.cai, b = rr.vout;
      var sq = Math.sqrt((a - b) * (a - b) + m * m), smin = 0.5 * (a + b - sq), dsmin = 0.5 * (1 - (a - b) / sq);
      var sq2 = Math.sqrt(smin * smin + m * m), vt = 0.5 * (smin + sq2), dvt = 0.5 * (1 + smin / sq2) * dsmin;
      vtUlt = vt;
      var Is = (vt - uout) / rr.Rout, dIs_in = dvt / rr.Rout, dIs_out = -1 / rr.Rout, Ie, dIe;
      if (Is > 0) { var th = Math.tanh(Is / rr.imax); Ie = rr.imax * th; dIe = 1 - th * th; } else { Ie = 0.001 * Is; dIe = 0.001; }
      var th2 = Math.tanh((uin - 2) / 0.5), iq = 0.0025 * (1 + th2), diq = 0.0025 * (1 - th2 * th2) / 0.5;
      var dIe_in = dIe * dIs_in, dIe_out = dIe * dIs_out;
      return { I: [Ie + iq, -iq, -Ie], dI: [[dIe_in + diq, dIe_out], [-diq, 0], [-dIe_in, -dIe_out]] };
    }, [null, function (u, uo) {   /* la salida no puede cruzar de golpe el "codo" del regulador; paso máx. 1 V */
      if ((uo - vtUlt) * (u - vtUlt) < 0) return vtUlt;
      var d = u - uo; return d > 1 ? uo + 1 : (d < -1 ? uo - 1 : u);
    }]);
    cx.VIG(function () {
      var I = e.ref(), pd = Math.max(0, (S.v[pt.n[0]] - S.v[pt.n[2]]) * Math.max(0, -I[2]));
      if (pd > 1.5) cx.alerta(pt.id, 'P', pd > 5 ? 'peligro' : 'aviso', pt.id + ' disipa ' + fmt(pd, 'W') + (pd > 5 ? ': se sobrecalentaría incluso con disipador pequeño' : ': necesita disipador'), pd);
      if (-I[2] > pt.p.imax * 1.05) cx.alerta(pt.id, 'I', 'aviso', pt.id + ' entrega más de ' + fmt(pt.p.imax, 'A') + ' (límite de corriente)', -I[2]);
    });
    return {
      conf: function () { rr.vout = pt.p.vout; rr.cai = pt.p.caida; rr.imax = pt.p.imax; },
      pines: function (o) { var I = e.ref(); o[0] = I[0]; o[1] = I[1]; o[2] = I[2]; }
    };
  };

  /* ---- TL431: referencia shunt (la entrada REF se comporta como una unión exponencial) ---- */
  DEF.TL431 = function (pt, cx) {
    var rr = { vref: 2.495, gon: 2, iref: 2e-6, w: 0.0025 };
    var e = cx.NL([pt.n[0], pt.n[1], pt.n[2]], [[0, 1], [2, 1]], function (u) {
      var z = (u[1] - rr.vref) / rr.w, g, dg;
      if (z < 0) { g = ex(z); dg = g / rr.w; } else { var q = ex(-z); g = 2 - q; dg = q / rr.w; }
      var x = u[0] - rr.vref, sq = Math.sqrt(x * x + 1e-4), xp = 0.5 * (x + sq), dxp = 0.5 * (1 + x / sq);
      var Ik = rr.gon * xp * g + 1e-7 * u[0], dka = rr.gon * dxp * g + 1e-7, dref = rr.gon * xp * dg;
      return { I: [Ik, -Ik - rr.iref, rr.iref], dI: [[dka, dref], [-dka, -dref], [0, 0]] };
    }, [null, function (u, uo) { return U.pnjlim(u - rr.vref + 0.6, uo - rr.vref + 0.6, rr.w, 0.57) - 0.6 + rr.vref; }]);
    return { conf: function () { rr.vref = pt.p.vref; }, pines: function (o) { var I = e.ref(); o[0] = I[0]; o[1] = I[1]; o[2] = I[2]; } };
  };

  /* ---- 555 ---- */
  DEF.NE555 = function (pt, cx) {
    var S = cx.S, g = pt.n[0], trig = pt.n[1], out = pt.n[2], rst = pt.n[3], ctrl = pt.n[4], thr = pt.n[5], dis = pt.n[6], vcc = pt.n[7];
    var nl = cx.nodo(), Q = false;
    cx.R(vcc, ctrl, 5000); cx.R(ctrl, nl, 5000); cx.R(nl, g, 5000); var rIcc = cx.R(vcc, g, 2000);
    var rDis = cx.R(dis, g, 1e9);
    var thH = cx.TH(out, vcc, 1e9, function () { return pt.p.tipo === 'CMOS' ? 0 : -1.5; });
    var thL = cx.TH(out, g, 1e9, function () { return pt.p.tipo === 'CMOS' ? 0 : 0.1; });
    function aplicar() {
      var rs = pt.p.tipo === 'CMOS' ? 25 : 12; rIcc.set(pt.p.tipo === 'CMOS' ? 50000 : 2000);
      thH.R = Q ? rs : 1e9; thL.R = Q ? 1e9 : rs; rDis.set(Q ? 1e9 : 10);
    }
    var ev = function () {
      var v = S.v, vg = v[g], thrHi = (v[thr] - vg) > (v[ctrl] - vg), trigLo = (v[trig] - vg) < (v[nl] - vg), rstLow = (v[rst] - vg) < 0.7, q0 = Q;
      if (rstLow) Q = false; else if (trigLo) Q = true; else if (thrHi) Q = false;
      if (Q !== q0) { aplicar(); return true; }
      return false;
    };
    ev.init = function () { Q = false; aplicar(); };
    cx.EV(ev);
    return {
      conf: function () { aplicar(); },
      pines: function (o) {
        var iH = thH.corriente(), iL = thL.corriente(), v = S.v;
        var i5a = (v[vcc] - v[ctrl]) / 5000, isup = (v[vcc] - v[g]) * rIcc.g, idis = (v[dis] - v[g]) * rDis.g;
        o[1] = 0; o[3] = 0; o[5] = 0;
        o[2] = iH + iL; o[6] = idis; o[4] = (v[ctrl] - v[nl]) / 5000 - i5a;
        o[7] = i5a + isup - iH; o[0] = -(o[2] + o[4] + o[6] + o[7]);
      },
      estado: function () { return { salida: Q }; }
    };
  };

  /* ---- optoacoplador ---- */
  DEF.OPTO = function (pt, cx) {
    var rr = { Is: 6e-14, n: 1.8, ctr: 1 }, vc = U.vcrit(rr.n * VT, rr.Is);
    var e = cx.NL([pt.n[0], pt.n[1], pt.n[2], pt.n[3]], [[0, 1], [2, 3]], function (u) {
      var e1 = ex(u[0] / (rr.n * VT)), id = rr.Is * (e1 - 1), gd = rr.Is * e1 / (rr.n * VT), th = Math.tanh(u[1] / 0.2), Ic = rr.ctr * id * th + 1e-9 * u[1];
      var dc0 = rr.ctr * gd * th, dc1 = rr.ctr * id * (1 - th * th) / 0.2 + 1e-9;
      return { I: [id, -id, Ic, -Ic], dI: [[gd, 0], [-gd, 0], [dc0, dc1], [-dc0, -dc1]] };
    }, [function (u, uo) { return U.pnjlim(u, uo, rr.n * VT, vc); }, null]);
    cx.VIG(function () { var i = Math.max(0, e.ref()[0]); if (i > 0.06) cx.alerta(pt.id, 'I', 'peligro', pt.id + ': el LED interno recibe ' + fmt(i, 'A') + ' (máx. típico 50–60 mA)', i); });
    return { conf: function () { rr.ctr = pt.p.ctr / 100; }, pines: function (o) { var I = e.ref(); for (var k = 0; k < 4; k++) o[k] = I[k]; }, estado: function () { return { i: e.ref()[0] }; } };
  };

  /* ---- relé ---- */
  DEF.RLY = function (pt, cx) {
    var S = cx.S, w = cx.W([pt.n[0]], [pt.n[1]], [400], [[0.4]]), rNO = cx.R(pt.n[2], pt.n[3], 1e9), rNC = cx.R(pt.n[2], pt.n[4], 0.05), est = false;
    function aplicar() { rNO.set(est ? 0.05 : 1e9); rNC.set(est ? 1e9 : 0.05); }
    var ev = function () {
      var vb = Math.abs(S.v[pt.n[0]] - S.v[pt.n[1]]), e0 = est;
      if (!est && vb >= pt.p.vpick) est = true; else if (est && vb <= pt.p.vdrop) est = false;
      if (est !== e0) { aplicar(); return true; } return false;
    };
    ev.init = function () { est = false; aplicar(); };
    cx.EV(ev);
    return {
      conf: function () { w.r[0] = pt.p.rbob; w.L[0][0] = pt.p.rbob * 1e-3; aplicar(); },
      pines: function (o) {
        var v = S.v, iNO = (v[pt.n[2]] - v[pt.n[3]]) * rNO.g, iNC = (v[pt.n[2]] - v[pt.n[4]]) * rNC.g;
        o[0] = w.i[0]; o[1] = -w.i[0]; o[2] = iNO + iNC; o[3] = -iNO; o[4] = -iNC;
      },
      estado: function () { return { cerrado: est }; }
    };
  };

  /* ---- varistor ---- */
  DEF.MOV = function (pt, cx) {
    var rr = { vv: 430 };
    var e = cx.NL([pt.n[0], pt.n[1]], [[0, 1]], function (u) {
      var a = Math.abs(u[0]), r = a / rr.vv, s = u[0] < 0 ? -1 : 1, i, g;
      if (r <= 1.7) { i = 1e-3 * Math.pow(r, 25); g = 25 * 1e-3 * Math.pow(r, 24) / rr.vv; }
      else { var i13 = 1e-3 * Math.pow(1.7, 25), g13 = 25 * i13 / (1.7 * rr.vv); i = i13 + g13 * (a - 1.7 * rr.vv); g = g13; }
      i = s * i + 1e-9 * u[0]; g += 1e-9;
      return { I: [i, -i], dI: [[g], [-g]] };
    }, [function (u, uo) { var d = u - uo, mx = 0.25 * rr.vv; return Math.abs(d) > mx ? uo + (d > 0 ? mx : -mx) : u; }]);
    cx.VIG(function () { var i = Math.abs(e.ref()[0]); if (i > 20) cx.alerta(pt.id, 'I', 'peligro', pt.id + ' conduce ' + fmt(i, 'A') + ': es una sobretensión que un varistor pequeño no aguantaría', i); });
    return { conf: function () { rr.vv = pt.p.vv; }, pines: function (o) { var i = e.ref()[0]; o[0] = i; o[1] = -i; } };
  };

  /* ---- fusible ---- */
  DEF.FUS = function (pt, cx) {
    var S = cx.S, r = cx.R(pt.n[0], pt.n[1], 0.02), h = 0, fund = false;
    var ev = function (dt) {
      if (fund) return false;
      var i = (S.v[pt.n[0]] - S.v[pt.n[1]]) * r.g, k = i / Math.max(pt.p.imax, 1e-6);
      h = Math.max(0, h + dt * (k * k - 1) / 0.5);
      if (h >= 1) { fund = true; r.set(1e9); cx.alerta(pt.id, 'F', 'peligro', pt.id + ' se fundió por sobrecorriente (' + fmt(Math.abs(i), 'A') + ' con ' + fmt(pt.p.imax, 'A') + ' nominales)', 1); return true; }
      return false;
    };
    ev.init = function () { h = 0; fund = false; r.set(0.02); };
    cx.EV(ev);
    return { pines: function (o) { var i = (S.v[pt.n[0]] - S.v[pt.n[1]]) * r.g; o[0] = i; o[1] = -i; }, estado: function () { return { fundido: fund, calor: Math.min(1, h) }; } };
  };
})(typeof window !== 'undefined' ? window : globalThis);

/* ---- ui_model ---- */
/* =====================================================================
   SIMULADOR · MODELO DEL ESQUEMA (sin DOM, probado en node)
   Piezas sobre una cuadrícula entera, cables horizontales/verticales,
   redes por igualdad de coordenadas, netlist para el motor, deshacer y (de)serialización.
   ===================================================================== */
(function (root) {
  'use strict';
  var SIM = root.TLSIM || (typeof require !== 'undefined' ? require('./sim_core.js') : null);
  var TIPOS = SIM.TIPOS, P = SIM.util.P;
  var MAX_PARTES = 250, MAX_CABLES = 1600, LIM = 4000;

  /* piezas solo del editor */
  TIPOS.GND = { nombre: 'Tierra (GND)', desc: 'Referencia de 0 V. Todo lo que se una aquí queda a tierra.', pines: ['GND'], p: {}, editor: true, corto: function () { return ''; } };
  TIPOS.SONDA = { nombre: 'Sonda del osciloscopio', desc: 'Lleva el voltaje del punto donde se conecta al canal elegido del osciloscopio.', pines: ['P'], editor: true,
    p: { canal: P('Canal', 1, 1, 4, '', { opciones: [1, 2, 3, 4] }) }, corto: function (p) { return 'CH' + p.canal; } };

  /* geometría: pines en coordenadas locales de cuadrícula (mismo orden que TIPOS[t].pines) y caja [x0,y0,x1,y1] */
  var DOS = { pines: [[0, 0], [4, 0]], caja: [0, -1, 4, 1] };
  var VERT = { pines: [[0, 0], [0, 4]], caja: [-1, 0, 1, 4] };
  var GEO = {
    R: DOS, C: DOS, L: DOS, NTC: DOS, D: DOS, DZ: DOS, LED: DOS, SW: DOS, MOV: DOS, FUS: DOS, VM: DOS, AM: DOS,
    V: VERT, BAT: VERT, I: VERT,
    POT: { pines: [[0, 0], [2, 2], [4, 0]], caja: [0, -1, 4, 2] },
    Q: { pines: [[2, 0], [0, 2], [2, 4]], caja: [0, 0, 2, 4] },
    M: { pines: [[2, 0], [0, 2], [2, 4]], caja: [0, 0, 2, 4] },
    OA: { pines: [[0, 3], [0, 1], [6, 2], [3, 0], [3, 4]], caja: [0, 0, 6, 4] },
    TR: { pines: [[0, 0], [0, 4], [4, 0], [4, 4]], caja: [0, 0, 4, 4] },
    PUENTE: { pines: [[0, 2], [4, 2], [2, 0], [2, 4]], caja: [0, 0, 4, 4] },
    REG: { pines: [[0, 1], [2, 3], [4, 1]], caja: [0, 0, 4, 3] },
    TL431: { pines: [[2, 0], [2, 4], [0, 3]], caja: [0, 0, 3, 4] },
    NE555: { pines: [[6, 7], [0, 7], [6, 3], [0, 1], [6, 5], [0, 5], [0, 3], [6, 1]], caja: [0, 0, 6, 8] },
    OPTO: { pines: [[0, 0], [0, 4], [4, 0], [4, 4]], caja: [0, 0, 4, 4] },
    RLY: { pines: [[0, 0], [0, 4], [6, 2], [6, 0], [6, 4]], caja: [0, 0, 6, 4] },
    GND: { pines: [[0, 0]], caja: [-1, 0, 1, 1.6] },
    SONDA: { pines: [[0, 0]], caja: [0, -1.6, 2.6, 0] }
  };
  var PREF = { R: 'R', POT: 'RV', NTC: 'RT', C: 'C', L: 'L', V: 'V', BAT: 'BT', I: 'I', SW: 'S', D: 'D', DZ: 'DZ', LED: 'LED', Q: 'Q', M: 'M', OA: 'U', TR: 'T', PUENTE: 'BR', REG: 'U', TL431: 'U', NE555: 'U', OPTO: 'OK', RLY: 'K', MOV: 'MOV', FUS: 'F', VM: 'VM', AM: 'AM', GND: 'GND', SONDA: 'CH' };
  var CATALOGO = [
    { cat: 'Pasivos', items: ['R', 'POT', 'NTC', 'C', 'L'] },
    { cat: 'Fuentes y tierra', items: ['V', 'BAT', 'I', 'GND'] },
    { cat: 'Semiconductores', items: ['D', 'DZ', 'LED', 'Q', 'M', 'PUENTE'] },
    { cat: 'Circuitos integrados', items: ['OA', 'REG', 'TL431', 'NE555', 'OPTO'] },
    { cat: 'Potencia y protección', items: ['TR', 'RLY', 'SW', 'FUS', 'MOV'] },
    { cat: 'Medición', items: ['VM', 'AM', 'SONDA'] }
  ];

  function rot(r, x, y) { switch (r & 3) { case 0: return [x, y]; case 1: return [-y, x]; case 2: return [-x, -y]; default: return [y, -x]; } }
  function key(x, y) { return (x + 8192) * 16384 + (y + 8192); }
  function enRango(v) { return Math.max(-LIM, Math.min(LIM, Math.round(v))); }

  /* ---------- validación de parámetros dentro de rangos realistas ---------- */
  function valida(t, k, v) {
    var d = TIPOS[t] && TIPOS[t].p[k]; if (!d) return undefined;
    if (d.bool) return !!v;
    if (d.sel) return d.opciones.indexOf(v) >= 0 ? v : undefined;
    if (d.opcional && (v === null || v === '' || v === undefined)) return null;
    var n = typeof v === 'number' ? v : SIM.num(v);
    if (!isFinite(n)) return undefined;
    return Math.max(d.min, Math.min(d.max, n));
  }
  var E24 = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
  var E12 = [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
  function serieE(v, serie) {
    var S = serie === 'E12' ? E12 : E24;
    if (!(v > 0)) return v;
    var dec = Math.floor(Math.log10(v)), m = v / Math.pow(10, dec), best = S[0] * 10, i;
    for (i = 0; i < S.length; i++) if (Math.abs(Math.log(S[i] / m)) < Math.abs(Math.log(best / m))) best = S[i];
    if (Math.abs(Math.log(10 / m)) < Math.abs(Math.log(best / m))) best = 10;
    return Number((best * Math.pow(10, dec)).toPrecision(3));
  }

  /* ---------- documento ---------- */
  function Doc() { this.partes = []; this.cables = []; this.nc = 1; this.pila = []; this.rehacerPila = []; this.v = 0; this._cache = null; this._ult = null; }
  var D = Doc.prototype;

  D.tocar = function () { this.v++; this._cache = null; };
  D.serializar = function () {
    return { v: 1, partes: this.partes.map(function (p) { var o = { id: p.id, t: p.t, x: p.x, y: p.y, r: p.r }; if (Object.keys(p.p).length) o.p = JSON.parse(JSON.stringify(p.p)); return o; }),
      cables: this.cables.map(function (c) { return [c.x1, c.y1, c.x2, c.y2]; }) };
  };
  D.cargar = function (j) {
    this.partes = []; this.cables = []; this.nc = 1;
    if (!j || typeof j !== 'object') { this.tocar(); return 0; }
    var ids = {}, self = this, malos = 0;
    (Array.isArray(j.partes) ? j.partes : []).slice(0, MAX_PARTES).forEach(function (q) {
      if (!q || !TIPOS[q.t] || !GEO[q.t]) { malos++; return; }
      var id = typeof q.id === 'string' && /^[A-Za-z0-9_]{1,12}$/.test(q.id) && !ids[q.id] ? q.id : self.nuevoId(q.t);
      ids[id] = 1;
      var pr = {}; if (q.p && typeof q.p === 'object') Object.keys(q.p).forEach(function (k) { var v = valida(q.t, k, q.p[k]); if (v !== undefined) pr[k] = v; });
      self.partes.push({ id: id, t: q.t, x: enRango(+q.x || 0), y: enRango(+q.y || 0), r: ((+q.r || 0) | 0) & 3, p: pr });
    });
    (Array.isArray(j.cables) ? j.cables : []).slice(0, MAX_CABLES).forEach(function (c) {
      if (!Array.isArray(c) || c.length < 4) { malos++; return; }
      var a = [enRango(+c[0] || 0), enRango(+c[1] || 0), enRango(+c[2] || 0), enRango(+c[3] || 0)];
      if ((a[0] === a[2]) === (a[1] === a[3])) { malos++; return; }   /* solo rectos y no nulos */
      self.cables.push({ id: self.nc++, x1: a[0], y1: a[1], x2: a[2], y2: a[3] });
    });
    this.pila = []; this.rehacerPila = []; this._ult = null; this.tocar();
    return malos;
  };
  D._u = function () {
    this.pila.push(JSON.stringify(this.serializar()));
    if (this.pila.length > 80) this.pila.shift();
    this.rehacerPila = []; this._ult = null;
  };
  D.puedeDeshacer = function () { return this.pila.length > 0; };
  D.puedeRehacer = function () { return this.rehacerPila.length > 0; };
  D.deshacer = function () {
    if (!this.pila.length) return false;
    this.rehacerPila.push(JSON.stringify(this.serializar()));
    var s = JSON.parse(this.pila.pop()), p = this.pila, r = this.rehacerPila; this.cargar(s); this.pila = p; this.rehacerPila = r; return true;
  };
  D.rehacer = function () {
    if (!this.rehacerPila.length) return false;
    this.pila.push(JSON.stringify(this.serializar()));
    var s = JSON.parse(this.rehacerPila.pop()), p = this.pila, r = this.rehacerPila; this.cargar(s); this.pila = p; this.rehacerPila = r; return true;
  };

  D.nuevoId = function (t) {
    var pre = PREF[t] || 'X', n = 1, usado = {};
    this.partes.forEach(function (p) { usado[p.id] = 1; });
    while (usado[pre + n]) n++;
    return pre + n;
  };
  D.parte = function (id) { for (var i = 0; i < this.partes.length; i++) if (this.partes[i].id === id) return this.partes[i]; return null; };
  D.agregar = function (t, x, y, r, p, id) {
    if (!TIPOS[t] || !GEO[t] || this.partes.length >= MAX_PARTES) return null;
    this._u();
    var pr = {}; if (p) Object.keys(p).forEach(function (k) { var v = valida(t, k, p[k]); if (v !== undefined) pr[k] = v; });
    var q = { id: id && !this.parte(id) ? id : this.nuevoId(t), t: t, x: enRango(x), y: enRango(y), r: (r | 0) & 3, p: pr };
    this.partes.push(q); this.tocar(); return q;
  };
  /* pines de una pieza en coordenadas de cuadrícula (opcionalmente en otra posición/rotación) */
  D.pines = function (q, x, y, r) {
    var g = GEO[q.t].pines, o = [], k, rr = r === undefined ? q.r : r, xx = x === undefined ? q.x : x, yy = y === undefined ? q.y : y;
    for (k = 0; k < g.length; k++) { var a = rot(rr, g[k][0], g[k][1]); o.push([xx + a[0], yy + a[1]]); }
    return o;
  };
  D.caja = function (q, x, y, r) {
    var c = GEO[q.t].caja, a = rot(r === undefined ? q.r : r, c[0], c[1]), b = rot(r === undefined ? q.r : r, c[2], c[3]), xx = x === undefined ? q.x : x, yy = y === undefined ? q.y : y;
    return [xx + Math.min(a[0], b[0]), yy + Math.min(a[1], b[1]), xx + Math.max(a[0], b[0]), yy + Math.max(a[1], b[1])];
  };

  /* ---------- cables ---------- */
  function lejos(c) { return c.x1 !== c.x2 || c.y1 !== c.y2; }
  function dentro(c, x, y) {   /* (x,y) en el interior estricto del cable */
    if (c.x1 === c.x2) { if (x !== c.x1) return false; var a = Math.min(c.y1, c.y2), b = Math.max(c.y1, c.y2); return y > a && y < b; }
    if (y !== c.y1) return false; var a2 = Math.min(c.x1, c.x2), b2 = Math.max(c.x1, c.x2); return x > a2 && x < b2;
  }
  D._pinesTodos = function () {
    var m = new Map(), self = this;
    this.partes.forEach(function (q) { self.pines(q).forEach(function (p) { m.set(key(p[0], p[1]), q.id); }); });
    return m;
  };
  /* ruta en L entre dos puntos evitando pasar por encima de pines ajenos */
  D.ruta = function (x1, y1, x2, y2, primeroH) {
    if (x1 === x2 && y1 === y2) return [];
    if (x1 === x2 || y1 === y2) return [[x1, y1, x2, y2]];
    var pines = this._pinesTodos(), self = this;
    function malo(segs) {
      var i, c, k;
      for (i = 0; i < segs.length; i++) {
        c = { x1: segs[i][0], y1: segs[i][1], x2: segs[i][2], y2: segs[i][3] };
        var ax = Math.min(c.x1, c.x2), bx = Math.max(c.x1, c.x2), ay = Math.min(c.y1, c.y2), by = Math.max(c.y1, c.y2), x, y;
        for (x = ax; x <= bx; x++) for (y = ay; y <= by; y++) { if (!((x === x1 && y === y1) || (x === x2 && y === y2)) && pines.has(key(x, y))) return true; }
      }
      return false;
    }
    var H = [[x1, y1, x2, y1], [x2, y1, x2, y2]], V = [[x1, y1, x1, y2], [x1, y2, x2, y2]];
    var orden = primeroH === false ? [V, H] : [H, V];
    for (var i = 0; i < 2; i++) if (!malo(orden[i])) return orden[i];
    return orden[0];
  };
  D.agregarCable = function (x1, y1, x2, y2, sinUndo, primeroH) {
    x1 = enRango(x1); y1 = enRango(y1); x2 = enRango(x2); y2 = enRango(y2);
    var segs = this.ruta(x1, y1, x2, y2, primeroH), self = this, nuevos = [];
    if (!segs.length || this.cables.length + segs.length > MAX_CABLES) return [];
    if (!sinUndo) this._u();
    segs.forEach(function (s) { var c = { id: self.nc++, x1: s[0], y1: s[1], x2: s[2], y2: s[3] }; self.cables.push(c); nuevos.push(c); });
    this.tocar(); return nuevos;
  };
  D.cable = function (id) { for (var i = 0; i < this.cables.length; i++) if (this.cables[i].id === id) return this.cables[i]; return null; };
  /* conjunto de segmentos "de un solo tramo": se sigue por esquinas donde solo se unen dos cables y nada más */
  D.tramo = function (id) {
    var c0 = this.cable(id); if (!c0) return [];
    var grado = new Map(), pines = this._pinesTodos(), self = this;
    function inc(k) { grado.set(k, (grado.get(k) || 0) + 1); }
    this.cables.forEach(function (c) { inc(key(c.x1, c.y1)); inc(key(c.x2, c.y2)); });
    function esCodo(x, y) {
      var k = key(x, y); if (grado.get(k) !== 2 || pines.has(k)) return false;
      for (var i = 0; i < self.cables.length; i++) if (dentro(self.cables[i], x, y)) return false;
      return true;
    }
    var out = [c0], visto = {}, cola = [c0]; visto[c0.id] = 1;
    while (cola.length) {
      var c = cola.pop();
      [[c.x1, c.y1], [c.x2, c.y2]].forEach(function (pt) {
        if (!esCodo(pt[0], pt[1])) return;
        self.cables.forEach(function (o) { if (!visto[o.id] && ((o.x1 === pt[0] && o.y1 === pt[1]) || (o.x2 === pt[0] && o.y2 === pt[1]))) { visto[o.id] = 1; out.push(o); cola.push(o); } });
      });
    }
    return out;
  };
  D.eliminarCables = function (ids) {
    var set = {}; ids.forEach(function (i) { set[i] = 1; });
    this._u(); this.cables = this.cables.filter(function (c) { return !set[c.id]; }); this.tocar();
  };
  D.eliminar = function (id) {
    var i; for (i = 0; i < this.partes.length; i++) if (this.partes[i].id === id) break;
    if (i >= this.partes.length) return false;
    this._u(); this.partes.splice(i, 1); this.tocar(); return true;
  };
  D.duplicar = function (id) {
    var q = this.parte(id); if (!q || this.partes.length >= MAX_PARTES) return null;
    return this.agregar(q.t, q.x + 2, q.y + 2, q.r, q.p);
  };
  D.limpiar = function () { this._u(); this.partes = []; this.cables = []; this.tocar(); };

  /* mapa de puntos movidos -> cables resultantes (los cables que tocan un pin movido lo siguen, con codo) */
  D.cablesTras = function (mapa, ajenos) {
    var nuevos = [], self = this, extra = 0;
    this.cables.forEach(function (c) {
      var ka = key(c.x1, c.y1), kb = key(c.x2, c.y2), ma = mapa.get(ka), mb = mapa.get(kb);
      if (ma && ajenos.has(ka)) ma = null; if (mb && ajenos.has(kb)) mb = null;
      if (!ma && !mb) { nuevos.push(c); return; }
      var a = ma || [c.x1, c.y1], b = mb || [c.x2, c.y2], segs = [];
      if (ma && mb) segs = rutaSimple(a[0], a[1], b[0], b[1], c.y1 === c.y2);
      else if (ma) segs = rutaDesde(b[0], b[1], a[0], a[1], c.y1 === c.y2, true);
      else segs = rutaDesde(a[0], a[1], b[0], b[1], c.y1 === c.y2, false);
      segs.forEach(function (s, i) { nuevos.push({ id: i === 0 ? c.id : (self.nc + extra++), x1: s[0], y1: s[1], x2: s[2], y2: s[3], _nuevo: i > 0 }); });
    });
    return nuevos;
  };
  function rutaSimple(x1, y1, x2, y2, h) {
    if (x1 === x2 && y1 === y2) return [];
    if (x1 === x2 || y1 === y2) return [[x1, y1, x2, y2]];
    return h ? [[x1, y1, x2, y1], [x2, y1, x2, y2]] : [[x1, y1, x1, y2], [x1, y2, x2, y2]];
  }
  /* F fijo, E' nuevo extremo; se mantiene el eje original que sale de F */
  function rutaDesde(fx, fy, ex, ey, horizontal) {
    if (fx === ex && fy === ey) return [];
    if (fx === ex || fy === ey) return [[fx, fy, ex, ey]];
    return horizontal ? [[fx, fy, ex, fy], [ex, fy, ex, ey]] : [[fx, fy, fx, ey], [fx, ey, ex, ey]];
  }
  D._aplicarCables = function (nuevos) {
    var self = this; this.cables = nuevos.filter(lejos).map(function (c) { var o = { id: c.id, x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2 }; if (c._nuevo) o.id = self.nc++; return o; });
  };
  /* cambia posición/rotación de una pieza arrastrando sus cables */
  D.ubicar = function (id, x, y, r, sinUndo) {
    var q = this.parte(id); if (!q) return false;
    x = enRango(x); y = enRango(y); r = (r | 0) & 3;
    if (x === q.x && y === q.y && r === q.r) return false;
    var m = this.cablesMapa(q, x, y, r);
    if (!sinUndo) this._u();
    this._aplicarCables(this.cablesTras(m.mapa, m.ajenos));
    q.x = x; q.y = y; q.r = r; this.tocar(); return true;
  };
  D.cablesMapa = function (q, x, y, r) {
    var viejos = this.pines(q), nuevos = this.pines(q, x, y, r), mapa = new Map(), ajenos = new Set(), self = this;
    viejos.forEach(function (p, i) { mapa.set(key(p[0], p[1]), nuevos[i]); });
    this.partes.forEach(function (o) { if (o !== q) self.pines(o).forEach(function (p) { ajenos.add(key(p[0], p[1])); }); });
    return { mapa: mapa, ajenos: ajenos };
  };
  /* vista previa sin modificar el documento */
  D.cablesPrevia = function (id, x, y, r) {
    var q = this.parte(id); if (!q) return this.cables;
    var m = this.cablesMapa(q, x, y, r); return this.cablesTras(m.mapa, m.ajenos).filter(lejos);
  };
  D.rotar = function (id) { var q = this.parte(id); return q ? this.ubicar(id, q.x, q.y, q.r + 1) : false; };

  /* parámetros */
  D.setParam = function (id, k, v) {
    var q = this.parte(id); if (!q) return undefined;
    var val = valida(q.t, k, v); if (val === undefined) return undefined;
    var clave = id + '.' + k, ahora = Date.now();
    if (!(this._ult && this._ult.k === clave && ahora - this._ult.t < 1500)) this._u();
    this._ult = { k: clave, t: ahora };
    var def = TIPOS[q.t].p[k].def;
    if (val === def || (val === null && def === null)) delete q.p[k]; else q.p[k] = val;
    this.v++;   /* no cambia la topología: la caché de redes sigue siendo válida */
    return val;
  };
  D.params = function (q) { return SIM.defecto(q.t, q.p); };

  /* ---------- redes y netlist ---------- */
  D.redes = function () {
    if (this._cache) return this._cache;
    var par = [], idx = new Map(), self = this;
    function id(k) { var i = idx.get(k); if (i === undefined) { i = par.length; par.push(i); idx.set(k, i); } return i; }
    function raiz(i) { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; }
    function unir(a, b) { a = raiz(a); b = raiz(b); if (a !== b) par[b] = a; }
    var puntos = new Map(), pinesDe = [], pinIdx = {};
    this.partes.forEach(function (q) {
      self.pines(q).forEach(function (p, k) { var kk = key(p[0], p[1]); var i = id(kk); puntos.set(kk, [p[0], p[1]]); pinIdx[q.id + ':' + k] = i; pinesDe.push({ q: q, k: k, i: i }); });
    });
    this.cables.forEach(function (c) {
      var ka = key(c.x1, c.y1), kb = key(c.x2, c.y2);
      puntos.set(ka, [c.x1, c.y1]); puntos.set(kb, [c.x2, c.y2]); unir(id(ka), id(kb));
    });
    puntos.forEach(function (xy, kk) {   /* punto en el interior de un cable: se une (empalme en T) */
      self.cables.forEach(function (c) { if (dentro(c, xy[0], xy[1])) unir(id(kk), id(key(c.x1, c.y1))); });
    });
    var cuenta = new Map(); pinesDe.forEach(function (p) { var r = raiz(p.i); cuenta.set(r, (cuenta.get(r) || 0) + 1); });
    var tierra = new Set(), hayTierra = false, avisos = [];
    pinesDe.forEach(function (p) { if (p.q.t === 'GND') { tierra.add(raiz(p.i)); hayTierra = true; } });
    var autoT = null;
    if (!hayTierra) {
      for (var i = 0; i < this.partes.length && !autoT; i++) {
        var q = this.partes[i];
        if (q.t === 'V' || q.t === 'BAT') { autoT = raiz(pinIdx[q.id + ':1']); tierra.add(autoT); avisos.push({ tipo: 'sin-tierra', texto: 'No hay símbolo GND: se tomó el negativo de ' + q.id + ' como 0 V. Coloca un GND para fijar la referencia.' }); }
      }
      if (!autoT && this.partes.length) avisos.push({ tipo: 'sin-tierra', texto: 'Falta la tierra: coloca un símbolo GND donde quieras tener 0 V.' });
    }
    var nodoDe = new Map(), n = 1;
    function nodo(r) { if (tierra.has(r)) return 0; var v = nodoDe.get(r); if (v === undefined) { v = n++; nodoDe.set(r, v); } return v; }
    var el = [], sondas = [], pinNodo = {}, sinConectar = [];
    this.partes.forEach(function (q) {
      var ns = [];
      self.pines(q).forEach(function (p, k) {
        var r = raiz(pinIdx[q.id + ':' + k]), nd = nodo(r);
        ns.push(nd); pinNodo[q.id + ':' + k] = nd;
        if (cuenta.get(r) === 1 && q.t !== 'GND') sinConectar.push({ id: q.id, k: k, x: p[0], y: p[1], pin: TIPOS[q.t].pines[k] });
      });
      if (q.t === 'SONDA') sondas.push({ id: q.id, canal: (self.params(q).canal | 0) || 1, nodo: ns[0] });
      else if (q.t !== 'GND') el.push({ id: q.id, t: q.t, n: ns, p: q.p });
    });
    var cableNodo = {};
    this.cables.forEach(function (c) { cableNodo[c.id] = nodo(raiz(id(key(c.x1, c.y1)))); });
    sinConectar.forEach(function (s) { if (/^(SONDA)$/.test(self.parte(s.id).t)) avisos.push({ tipo: 'sonda', texto: 'La sonda ' + s.id + ' no está conectada.' }); });
    var firma = JSON.stringify(el.map(function (e) { return [e.id, e.t, e.n]; })) + '|' + JSON.stringify(sondas.map(function (s) { return [s.id, s.canal, s.nodo]; }));
    this._cache = { netlist: { elementos: el }, sondas: sondas, nNodos: n, pinNodo: pinNodo, cableNodo: cableNodo, sinConectar: sinConectar, avisos: avisos, firma: firma, hayTierra: hayTierra || !!autoT };
    return this._cache;
  };
  /* nodo en un punto de la cuadrícula (pin o cable) o -1 */
  D.nodoEn = function (x, y) {
    var r = this.redes(), q, k, p, i;
    for (i = 0; i < this.partes.length; i++) { q = this.partes[i]; p = this.pines(q); for (k = 0; k < p.length; k++) if (p[k][0] === x && p[k][1] === y) return r.pinNodo[q.id + ':' + k]; }
    for (i = 0; i < this.cables.length; i++) {
      var c = this.cables[i];
      if ((c.x1 === x && c.y1 === y) || (c.x2 === x && c.y2 === y) || dentro(c, x, y)) return r.cableNodo[c.id];
    }
    return -1;
  };

  /* ---------- exportación para la copia de seguridad ---------- */
  function limpiarEntrada(j) { var d = new Doc(); d.cargar(j); return d.serializar(); }

  var API = { Doc: Doc, GEO: GEO, PREF: PREF, CATALOGO: CATALOGO, rot: rot, key: key, valida: valida, serieE: serieE, dentro: dentro, limpiar: limpiarEntrada, MAX_PARTES: MAX_PARTES, MAX_CABLES: MAX_CABLES };
  SIM.modelo = API;
  root.TLSIMMODEL = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);

/* ---- ui_stock ---- */
/* =====================================================================
   SIMULADOR · LISTA DE PIEZAS DEL CIRCUITO y comparación con el stock del taller
   Módulo puro (sin DOM): agrupa las piezas de un circuito y las busca en el
   inventario por categoría, palabras clave y valores escritos en el nombre.
   Si no puede confirmar una coincidencia dice "revisar", nunca la da por buena.
   ===================================================================== */
(function (root) {
  'use strict';
  var SIM = root.TLSIM, TIPOS = SIM.TIPOS, fmt = SIM.fmt;
  var API = {};

  function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function c3(x) { return Number(Number(x).toPrecision(3)); }
  function coma(x) { return String(c3(x)).replace('.', ','); }
  function potTxt(w) { return w === 0.125 ? '1/8 W' : w === 0.25 ? '1/4 W' : w === 0.5 ? '1/2 W' : coma(w) + ' W'; }
  function capTxt(f) { return f >= 1e-6 && f < 1 ? coma(f * 1e6) + ' µF' : fmt(f, 'F'); }
  function cerca(a, b, tol) { return b > 0 && Math.abs(a - b) <= b * tol; }

  /* ---------- números con unidad dentro de un texto: "4k7", "100nF", "1/4W 330Ω", "5V1" ---------- */
  var MUL = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
  var TAMANOS = /^(0201|0402|0603|0805|1206|1210|1812|2010|2512)$/;
  function unidad(s) {
    if (!s) return '';
    var l = s.toLowerCase();
    if (l === 'ohm' || l === 'ohms' || s === 'Ω' || s === 'Ω') return 'ohm';
    if (l === 'hz') return 'Hz';
    return s.toUpperCase();
  }
  function valores(texto) {
    var t = String(texto == null ? '' : texto).replace(/\s+/g, ' '), out = [];
    t = t.replace(/(\d+)([pnuµμmkKMG])(\d{1,3})(?![A-Za-z0-9])/g, function (m, a, p, b) { out.push({ v: parseFloat(a + '.' + b) * MUL[p], u: '', pf: true }); return ' '; });
    t = t.replace(/(\d+)[rR](\d{1,3})(?![A-Za-z0-9])/g, function (m, a, b) { out.push({ v: parseFloat(a + '.' + b), u: 'ohm', pf: false }); return ' '; });
    t = t.replace(/(\d+)[vV](\d{1,2})(?![A-Za-z0-9])/g, function (m, a, b) { out.push({ v: parseFloat(a + '.' + b), u: 'V', pf: false }); return ' '; });
    t = t.replace(/(\d)\s+((?:meg|Meg|MEG|[pnuµμmkKM])?(?:ohms?|Ohms?|Ω|Ω|Hz|[FHVAW]))(?![A-Za-z])/g, '$1$2');
    t = t.replace(/(\d)\s+([kKM])(?![A-Za-z])/g, '$1$2');
    var re = /(\d+(?:[.,]\d+)?)(meg|Meg|MEG|[pnuµμmkKMG])?(ohms?|Ohms?|Ω|Ω|Hz|HZ|hz|[fFhHvVaAwW])?(?![A-Za-z0-9µμΩΩ])(?!\s*%)/g, m;
    while ((m = re.exec(t))) {
      var crudo = m[1], pre = m[2], uni = m[3], antes = m.index > 0 ? t.charAt(m.index - 1) : '', desp = t.charAt(m.index + m[0].length);
      var desnudo = !pre && !uni;
      if (desnudo) {
        if (antes === '/' || desp === '/') continue;
        if (/[A-Za-z]/.test(antes) && !/[rR]/.test(antes)) continue;
        if (TAMANOS.test(crudo)) continue;
      }
      var v = parseFloat(crudo.replace(',', '.'));
      if (!isFinite(v)) continue;
      if (pre) v *= /^meg$/i.test(pre) ? 1e6 : MUL[pre];
      out.push({ v: v, u: unidad(uni), pf: !!pre });
    }
    return out;
  }
  var ohmOK = function (x) { return x.u === 'ohm' || x.u === ''; };
  var capOK = function (x) { return x.u === 'F' || (x.u === '' && x.pf); };
  var indOK = function (x) { return x.u === 'H' || (x.u === '' && x.pf); };
  var vOK = function (x) { return x.u === 'V'; };
  var aOK = function (x) { return x.u === 'A'; };
  /* 'si' = hay un valor igual; 'no' = hay valores pero ninguno coincide; 'nada' = el texto no trae valor de ese tipo */
  function buscaVal(vals, ok, v, tol) {
    var hay = false;
    for (var i = 0; i < vals.length; i++) { if (!ok(vals[i])) continue; hay = true; if (cerca(vals[i].v, v, tol)) return 'si'; }
    return hay ? 'no' : 'nada';
  }
  function res(est, nota, n) { return { e: est, nota: nota || '', n: n }; }

  /* ---------- tablas conocidas ---------- */
  var ZEN47 = [3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100]; /* 1N4728 … 1N4764 */
  var CANALES = [[/\b(lm358|lm1458|tl072|tl082|ne5532|lm833|mcp602)\b/, 2], [/\b(lm324|tl074|tl084)\b/, 4]];
  var COLORES = [['rojo', /\b(rojo|rojos|roja|red)\b/], ['verde', /\b(verde|verdes|green)\b/], ['amarillo', /\b(amarillo|amarillos|ambar|amber|naranja|orange|yellow)\b/], ['azul', /\b(azul|azules|blue)\b/], ['blanco', /\b(blanco|blancos|white)\b/]];
  var RE_NPN = /\b(2n2222a?|pn2222a?|2n3904|bc54[6-9]|bc550|bc337|bc338|bc639|bc10[789]|bd135|bd137|bd139|bd233|tip31|tip41|tip120|tip122|tip3055|2n3055|2n5551|2n4401|2n5088|2n2219a?|s8050|c945|c1815|mpsa42|mpsa06|2sc\d+|2sd\d+)/;
  var RE_PNP = /\b(2n2907a?|pn2907a?|2n3906|bc55[6-9]|bc560|bc327|bc328|bc640|bc17[789]|bd136|bd138|bd140|bd234|tip32|tip42|tip125|tip127|2n4403|2n5401|s8550|a1015|a733|mpsa92|mpsa56|2sa\d+|2sb\d+)/;
  var RE_PMOS = /canal p|p-channel|\bpmos\b|\birf9|\birfr9|\birfu9|\birf4905|\birf5305|\bao3401|\bfqp\d+p|\bstp\d+p|\birl9/;
  var RE_NMOS = /canal n|n-channel|\bnmos\b|\birf[a-z]?\d|\birl[a-z]?\d|\b2n7000|\b2n7002|\bbs170|\bbss138|\bao3400|\bfqp\d+n|\bstp\d+n/;

  function colorDe(nt) { var r = []; COLORES.forEach(function (c) { if (c[1].test(nt)) r.push(c[0]); }); return r; }
  function polar(nt) {
    var a = /\bnpn\b/.test(nt), b = /\bpnp\b/.test(nt);
    if (a && !b) return 'NPN'; if (b && !a) return 'PNP';
    if (a && b) return null;
    var n = RE_NPN.test(nt), p = RE_PNP.test(nt);
    if (n && !p) return 'NPN'; if (p && !n) return 'PNP';
    return null;
  }
  function canalMos(nt) { var p = RE_PMOS.test(nt), n = RE_NMOS.test(nt); if (p) return 'P'; if (n) return 'N'; return null; }
  function subDiodo(nt) {
    if (/schottky|\b1n581[7-9]|\b1n582[0-2]|\bsb[1-9]\d{2}\b|\bss[1-9]\d\b|\bbat[4-8]\d|\bsr\d{3}\b|\bmbr/.test(nt)) return 'schottky';
    if (/1n4148|1n914|1n4448|\bsenal\b|signal|\bbav\d\d|\bll4148/.test(nt)) return 'señal';
    if (/1n400[1-7]|1n540[0-8]|rectific|\bfr[13]0[1-7]\b|\buf400[1-7]|\bmur\d|\bm[1-7]\b/.test(nt)) return 'rectificador';
    return null;
  }
  function vzDe(f) {
    var r = [], m = /1n47([2-6]\d)/.exec(f.nt);
    if (m) { var k = parseInt(m[1], 10) - 28; if (k >= 0 && k < ZEN47.length) r.push(ZEN47[k]); }
    f.vals.forEach(function (x) { if (vOK(x)) r.push(x.v); });
    return r;
  }
  function vRegDe(nt) {
    var m = /\b(?:l|lm|ua|mc|ka|kia)?78(0[5689]|1[0258]|2[04])\b/.exec(nt);
    if (m) return { v: parseInt(m[1], 10), bajo: false };
    m = /\b(?:lm)?78l(\d\d)\b/.exec(nt);
    if (m) return { v: parseInt(m[1], 10), bajo: true };
    if (/1117[-\s]?3[.,]?3|ld1117s?33|lm3940/.test(nt)) return { v: 3.3, bajo: false };
    return null;
  }
  function canalesOA(nt) { for (var i = 0; i < CANALES.length; i++) if (CANALES[i][0].test(nt)) return CANALES[i][1]; return 1; }
  var STD_REL = [3, 5, 6, 9, 12, 24, 48];
  function relNominal(vpick) {
    var nom = vpick / 0.75, best = STD_REL[0], i;
    for (i = 0; i < STD_REL.length; i++) if (Math.abs(Math.log(STD_REL[i] / nom)) < Math.abs(Math.log(best / nom))) best = STD_REL[i];
    return Math.abs(Math.log(best / nom)) < 0.15 ? best : null;
  }

  /* ---------- definiciones por tipo de pieza ----------
     clave(par): agrupa piezas iguales · datos(par): lo que se acumula · etq(g): texto para mostrar
     cand: filas del stock que podrían servir · casa(f, g): 'si' | 'quiza' | 'no' */
  var DEF = {
    R: {
      cat: 'Resistencia', cats: ['Resistencia'], kw: /resisten|resistor|ohm/, ex: /potenci|trimmer|preset|ntc|ptc|termistor|varistor|\bldr\b|fotorresist/,
      clave: function (q) { return 'R' + c3(q.ohm); }, datos: function (q) { return { ohm: q.ohm, pot: q.pot }; },
      nombre: function (g) { return 'Resistencia ' + fmt(g.ohm, 'Ω'); }, valor: function (g) { return fmt(g.ohm, 'Ω'); },
      etq: function (g) { return 'Resistencia ' + fmt(g.ohm, 'Ω'); },
      aviso: function (g) { return g.pot > 0.25 ? 'En el simulador está configurada para ' + potTxt(g.pot) + (g.pot >= 50 ? ' (un valor alto para que no se queme en la prueba)' : '') + ': calcula cuánta potencia disipa de verdad (V²/R) y elige una real de esa potencia o más.' : ''; },
      casa: function (f, g) {
        var r = buscaVal(f.vals, ohmOK, g.ohm, 0.011);
        return r === 'si' ? res('si') : r === 'no' ? res('no') : res('quiza', 'sin valor claro: revisa si trae ' + fmt(g.ohm, 'Ω'));
      }
    },
    POT: {
      cat: 'Resistencia', cats: [], kw: /potenci|trimmer|trimpot|preset/, ex: null,
      clave: function (q) { return 'POT' + c3(q.ohm); }, datos: function (q) { return { ohm: q.ohm }; },
      nombre: function (g) { return 'Potenciómetro ' + fmt(g.ohm, 'Ω'); }, valor: function (g) { return fmt(g.ohm, 'Ω'); },
      etq: function (g) { return 'Potenciómetro ' + fmt(g.ohm, 'Ω'); },
      casa: function (f, g) {
        var r = buscaVal(f.vals, ohmOK, g.ohm, 0.011);
        return r === 'si' ? res('si') : r === 'no' ? res('no') : res('quiza', 'sin valor claro: revisa si es de ' + fmt(g.ohm, 'Ω'));
      }
    },
    NTC: {
      cat: 'Resistencia', cats: [], kw: /\bntc\b|termistor/, ex: /\bptc\b/,
      clave: function (q) { return 'NTC' + c3(q.r25); }, datos: function (q) { return { ohm: q.r25 }; },
      nombre: function (g) { return 'Termistor NTC ' + fmt(g.ohm, 'Ω'); }, valor: function (g) { return fmt(g.ohm, 'Ω'); },
      etq: function (g) { return 'Termistor NTC ' + fmt(g.ohm, 'Ω') + ' a 25 °C'; },
      casa: function (f, g) {
        var r = buscaVal(f.vals, ohmOK, g.ohm, 0.011);
        return r === 'si' ? res('si') : r === 'no' ? res('no') : res('quiza', 'sin valor claro: revisa si es de ' + fmt(g.ohm, 'Ω'));
      }
    },
    C: {
      cat: 'Capacitor', cats: ['Capacitor'], kw: /capacit|condensador|electrolit|ceramic|\bmlcc\b/, ex: null,
      clave: function (q) { return 'C' + c3(q.f); }, datos: function (q) { return { f: q.f, vmax: q.vmax, polar: q.polar ? 1 : 0 }; },
      exigeV: function (g) { return g.polar || g.vmax > 50; },
      nombre: function (g) { return 'Capacitor ' + capTxt(g.f) + (g.polar ? ' electrolítico' : ''); }, valor: function (g) { return capTxt(g.f); },
      etq: function (g) { return 'Capacitor ' + capTxt(g.f) + (g.polar ? ' electrolítico' : '') + (DEF.C.exigeV(g) ? ' · ≥ ' + coma(g.vmax) + ' V' : ''); },
      casa: function (f, g) {
        var r = buscaVal(f.vals, capOK, g.f, 0.011);
        if (r === 'no') return res('no');
        if (r === 'nada') return res('quiza', 'sin valor claro: revisa si trae ' + capTxt(g.f));
        if (DEF.C.exigeV(g)) {
          var vs = f.vals.filter(vOK).map(function (x) { return x.v; });
          if (vs.length && Math.max.apply(null, vs) < g.vmax * 0.999) return res('quiza', 'aguanta ' + coma(Math.max.apply(null, vs)) + ' V y el circuito usa ' + coma(g.vmax) + ' V');
        }
        return res('si');
      }
    },
    L: {
      cat: 'Bobina / Transformador', cats: ['Bobina / Transformador'], kw: /bobina|inductor|choke|inductancia/, ex: /transformador|trafo/,
      clave: function (q) { return 'L' + c3(q.h); }, datos: function (q) { return { h: q.h, imax: q.imax }; },
      nombre: function (g) { return 'Bobina ' + fmt(g.h, 'H'); }, valor: function (g) { return fmt(g.h, 'H'); },
      etq: function (g) { return 'Bobina ' + fmt(g.h, 'H') + (g.imax > 1 ? ' · ≥ ' + coma(g.imax) + ' A' : ''); },
      casa: function (f, g) {
        var r = buscaVal(f.vals, indOK, g.h, 0.011);
        return r === 'si' ? res('si') : r === 'no' ? res('no') : res('quiza', 'sin valor claro: revisa si es de ' + fmt(g.h, 'H'));
      }
    },
    BAT: {
      cat: 'Batería', cats: ['Batería'], kw: /bateria|\bpila|\bbat\b|baterias/, ex: null,
      clave: function (q) { return 'BAT' + c3(q.v); }, datos: function (q) { return { v: q.v }; },
      nombre: function (g) { return 'Batería ' + fmt(g.v, 'V'); }, valor: function (g) { return fmt(g.v, 'V'); },
      etq: function (g) { return 'Batería o pila de ' + fmt(g.v, 'V'); },
      casa: function (f, g) {
        var r = buscaVal(f.vals, vOK, g.v, 0.06);
        return r === 'si' ? res('si') : r === 'no' ? res('no') : res('quiza', 'sin voltaje claro: revisa si es de ' + fmt(g.v, 'V'));
      }
    },
    SW: {
      cat: 'Otro', cats: [], kw: /interruptor|pulsador|switch|boton|\bsw\b/, ex: null,
      clave: function () { return 'SW'; }, datos: function () { return {}; },
      nombre: function () { return 'Interruptor o pulsador'; }, valor: function () { return ''; }, etq: function () { return 'Interruptor o pulsador'; },
      casa: function () { return res('si'); }
    },
    D: {
      cat: 'Diodo', cats: ['Diodo'], kw: /diodo|diode|1n4148|1n400\d|1n540\d|schottky|rectific/, ex: /zener|bzx|1n47[2-6]\d|\bled\b|puente|bridge|\bkbp|\bkbl|\bkbu|\bgbu|\bw10\b|\bb80c/,
      clave: function (q) { return 'D' + q.modelo; }, datos: function (q) { return { modelo: q.modelo, imax: q.imax }; },
      ej: { 'señal': '1N4148', rectificador: '1N4007', schottky: '1N5819' },
      nombre: function (g) { return 'Diodo ' + g.modelo + ' (p. ej. ' + DEF.D.ej[g.modelo] + ')'; }, valor: function () { return ''; },
      etq: function (g) { return 'Diodo ' + g.modelo + ' (p. ej. ' + DEF.D.ej[g.modelo] + ')' + (g.imax > 1 ? ' · ≥ ' + coma(g.imax) + ' A' : ''); },
      casa: function (f, g) {
        var s = subDiodo(f.nt);
        if (!s) return res('quiza', 'no dice si es de ' + g.modelo);
        if (s !== g.modelo) return res('no');
        if (g.imax > 1 && /1n400[1-7]/.test(f.nt)) return res('quiza', 'los 1N4001–1N4007 son de 1 A y el circuito pide ≥ ' + coma(g.imax) + ' A');
        return res('si');
      }
    },
    DZ: {
      cat: 'Diodo', cats: [], kw: /zener|bzx|1n47[2-6]\d/, ex: null,
      clave: function (q) { return 'DZ' + c3(q.vz); }, datos: function (q) { return { vz: q.vz, pmax: q.pmax }; },
      nombre: function (g) { return 'Diodo Zener ' + fmt(g.vz, 'V'); }, valor: function (g) { return fmt(g.vz, 'V'); },
      etq: function (g) { return 'Diodo Zener ' + fmt(g.vz, 'V') + (g.pmax > 0.5 ? ' · ≥ ' + coma(g.pmax) + ' W' : ''); },
      casa: function (f, g) {
        var vs = vzDe(f);
        if (!vs.length) return res('quiza', 'sin voltaje claro: revisa si es de ' + fmt(g.vz, 'V'));
        return vs.some(function (v) { return cerca(v, g.vz, 0.03); }) ? res('si') : res('no');
      }
    },
    LED: {
      cat: 'Pantalla / LED', cats: ['Pantalla / LED'], kw: /\bleds?\b|diodo led|diodo emisor/, ex: /display|7 seg|siete seg|\blcd\b|oled|matriz|pantalla|infrarroj|\bir\b|laser|fotodiodo/,
      clave: function (q) { return 'LED' + q.color; }, datos: function (q) { return { color: q.color }; },
      nombre: function (g) { return 'LED ' + g.color; }, valor: function () { return ''; }, etq: function (g) { return 'LED ' + g.color; },
      casa: function (f, g) {
        var c = colorDe(f.nt);
        if (!c.length) return res('quiza', 'no dice el color');
        return c.indexOf(g.color) >= 0 ? res('si') : res('no');
      }
    },
    Q: {
      cat: 'Transistor', cats: ['Transistor'], kw: /transistor|\bbjt\b|\bnpn\b|\bpnp\b|2n2222|2n3904|2n2907|2n3906|\bbc5[4-6]\d|\bbc3[23]\d|\bbd13\d|\bbd14\d|\btip\d+|2n3055|s805\d|\bc945|\ba733|\b2s[abcd]\d+|pn2222|\bmpsa\d+|2n5551|2n5401/,
      ex: /mosfet|\birf[a-z]?\d|\birl[a-z]?\d|\bfqp|2n7000|\bbs170|\bbss138|\bao34/,
      clave: function (q) { return 'Q' + q.tipo; }, datos: function (q) { return { tipo: q.tipo }; },
      nombre: function (g) { return 'Transistor ' + g.tipo + (g.tipo === 'NPN' ? ' (p. ej. 2N2222 o BC547)' : ' (p. ej. 2N3906 o BC557)'); }, valor: function () { return ''; },
      etq: function (g) { return 'Transistor ' + g.tipo + (g.tipo === 'NPN' ? ' (p. ej. 2N2222 o BC547)' : ' (p. ej. 2N3906 o BC557)'); },
      casa: function (f, g) {
        var p = polar(f.nt);
        if (!p) return res('quiza', 'no dice si es NPN o PNP');
        return p === g.tipo ? res('si') : res('no');
      }
    },
    M: {
      cat: 'MOSFET', cats: ['MOSFET'], kw: /mosfet|\birf[a-z]?\d|\birl[a-z]?\d|\bfqp\d|2n7000|2n7002|\bbs170|\bbss138|\bao340[01]|\bnmos\b|\bpmos\b|canal [np]\b|p-channel|n-channel|\bstp\d+[np]/, ex: null,
      clave: function (q) { return 'M' + q.tipo; }, datos: function (q) { return { tipo: q.tipo, vth: q.vth }; },
      nombre: function (g) { return 'MOSFET canal ' + g.tipo; }, valor: function () { return ''; },
      etq: function (g) { return 'MOSFET canal ' + g.tipo + ' · Vth ≈ ' + coma(g.vth) + ' V'; },
      casa: function (f, g) {
        var c = canalMos(f.nt);
        if (!c) return res('quiza', 'no dice si es de canal N o P');
        return c === g.tipo ? res('si') : res('no');
      }
    },
    PUENTE: {
      cat: 'Diodo', cats: [], kw: /puente|bridge|\bkbp\d*|\bkbl\d*|\bkbu\d*|\bgbu\d*|\bgbj\d*|\bdb10\d|\bb80c\d*|\bdf0\d+|\bmb\d+s\b|\bw0\d{2}\b|\b2w\d+/, ex: null,
      clave: function () { return 'PUENTE'; }, datos: function () { return {}; },
      nombre: function () { return 'Puente rectificador'; }, valor: function () { return ''; }, etq: function () { return 'Puente rectificador (o 4 diodos rectificadores)'; },
      casa: function () { return res('si'); }
    },
    OA: {
      cat: 'Integrado', cats: [], kw: /operacional|op-?amp|\b(?:lm|ua|mc|sn)?741\b|\blm358\b|\blm324\b|\btl0[78][124]\b|\bne5532\b|\bop-?07\b|\blm1458\b|\blf35[67]\b|\blm833\b/, ex: null,
      clave: function () { return 'OA'; }, datos: function () { return {}; },
      nombre: function () { return 'Amplificador operacional (p. ej. LM358 o TL072)'; }, valor: function () { return ''; },
      etq: function () { return 'Amplificador operacional (p. ej. LM358 o TL072)'; },
      casa: function (f) { return res('si', '', canalesOA(f.nt)); }
    },
    REG: {
      cat: 'Integrado', cats: [], kw: /\b(?:l|lm|ua|mc|ka|kia)?78(0[5689]|1[0258]|2[04])\b|\b(?:lm)?78l\d\d\b|1117|ld1117|lm3940|regulador/, ex: null,
      clave: function (q) { return 'REG' + c3(q.vout); }, datos: function (q) { return { vout: q.vout, imax: q.imax }; },
      nombre: function (g) { return 'Regulador de ' + fmt(g.vout, 'V') + ' (' + DEF.REG.ej(g.vout) + ')'; }, valor: function (g) { return fmt(g.vout, 'V'); },
      ej: function (v) { return v === 3.3 ? 'p. ej. AMS1117-3.3' : 'p. ej. 78' + ('0' + Math.round(v)).slice(-2); },
      etq: function (g) { return 'Regulador de ' + fmt(g.vout, 'V') + ' (' + DEF.REG.ej(g.vout) + ')'; },
      casa: function (f, g) {
        var r = vRegDe(f.nt);
        if (!r) return res('quiza', 'no dice el voltaje: revisa si es de ' + fmt(g.vout, 'V'));
        if (!cerca(r.v, g.vout, 0.01)) return res('no');
        return r.bajo ? res('quiza', 'es de la familia 78L (solo 100 mA): revisa que la carga no pase de eso') : res('si');
      }
    },
    TL431: {
      cat: 'Integrado', cats: [], kw: /tl431|\b431\b|referencia (de )?voltaje|referencia shunt/, ex: null,
      clave: function () { return 'TL431'; }, datos: function () { return {}; },
      nombre: function () { return 'Referencia TL431'; }, valor: function () { return ''; }, etq: function () { return 'Referencia TL431'; },
      casa: function () { return res('si'); }
    },
    NE555: {
      cat: 'Integrado', cats: [], kw: /\b(?:ne|lm|ca|na|sa|tlc|icm|ts|lmc)?555[a-z]?\b|\b7555\b|temporizador/, ex: null,
      clave: function (q) { return 'NE555' + q.tipo; }, datos: function (q) { return { tipo: q.tipo }; },
      nombre: function (g) { return g.tipo === 'CMOS' ? 'Temporizador 555 CMOS (p. ej. TLC555)' : 'Temporizador NE555'; }, valor: function () { return ''; },
      etq: function (g) { return g.tipo === 'CMOS' ? 'Temporizador 555 CMOS (p. ej. TLC555)' : 'Temporizador NE555'; },
      casa: function (f, g) {
        var cm = /tlc555|icm7555|\b7555\b|ts555|lmc555|cmos/.test(f.nt);
        if (g.tipo === 'CMOS') return cm ? res('si') : res('quiza', 'parece un 555 normal y el circuito usa uno CMOS');
        return cm ? res('quiza', 'es un 555 CMOS y el circuito usa el normal (se comportan distinto)') : res('si');
      }
    },
    OPTO: {
      cat: 'Integrado', cats: [], kw: /optoacoplador|optocoupler|\bopto\b|\bpc817|\bel817|\bltv-?817|\bsfh615|\b4n2[5-8]|\b4n3[5-7]|\bcny17|\bh11a\d/, ex: null,
      clave: function () { return 'OPTO'; }, datos: function () { return {}; },
      nombre: function () { return 'Optoacoplador (p. ej. PC817)'; }, valor: function () { return ''; }, etq: function () { return 'Optoacoplador (p. ej. PC817)'; },
      casa: function () { return res('si'); }
    },
    TR: {
      cat: 'Bobina / Transformador', cats: [], kw: /transformador|trafo/, ex: null,
      clave: function (q) { return 'TR' + c3(q.relacion); }, datos: function (q) { return { rel: q.relacion }; },
      nombre: function (g) { return 'Transformador reductor ' + coma(g.rel) + ':1'; }, valor: function () { return ''; },
      etq: function (g) { return 'Transformador ' + coma(g.rel) + ':1'; },
      casa: function (f, g) { return res('quiza', 'confirma que su relación (≈ ' + coma(g.rel) + ':1) y su secundario sirvan para este circuito'); }
    },
    RLY: {
      cat: 'Relé', cats: ['Relé'], kw: /\brele\b|reles|relay|\brly\b/, ex: null,
      nom: function (g) { return relNominal(g.vpick); },
      clave: function (q) { return 'RLY' + (relNominal(q.vpick) || 'x' + c3(q.vpick)); }, datos: function (q) { return { vpick: q.vpick, rbob: q.rbob }; },
      nombre: function (g) { var n = DEF.RLY.nom(g); return 'Relé de bobina ' + (n ? '≈ ' + n + ' V' : 'que cierra a ' + coma(g.vpick) + ' V'); }, valor: function (g) { var n = DEF.RLY.nom(g); return n ? n + ' V' : ''; },
      etq: function (g) { var n = DEF.RLY.nom(g); return 'Relé de bobina ' + (n ? '≈ ' + n + ' V' : 'que cierra a ' + coma(g.vpick) + ' V') + ' (≈ ' + fmt(g.rbob, 'Ω') + ')'; },
      casa: function (f, g) {
        var n = DEF.RLY.nom(g);
        if (!n) return res('quiza', 'confirma que su bobina cierre a ' + coma(g.vpick) + ' V');
        var r = buscaVal(f.vals, vOK, n, 0.08);
        return r === 'si' ? res('si') : r === 'no' ? res('no') : res('quiza', 'sin voltaje de bobina claro: revisa si es de ' + n + ' V');
      }
    },
    FUS: {
      cat: 'Otro', cats: [], kw: /fusible|\bfuse\b/, ex: null,
      clave: function (q) { return 'FUS' + c3(q.imax); }, datos: function (q) { return { imax: q.imax }; },
      nombre: function (g) { return 'Fusible de ' + fmt(g.imax, 'A'); }, valor: function (g) { return fmt(g.imax, 'A'); }, etq: function (g) { return 'Fusible de ' + fmt(g.imax, 'A'); },
      casa: function (f, g) {
        var r = buscaVal(f.vals, aOK, g.imax, 0.011);
        return r === 'si' ? res('si') : r === 'no' ? res('no') : res('quiza', 'sin corriente clara: revisa si es de ' + fmt(g.imax, 'A'));
      }
    },
    MOV: {
      cat: 'Otro', cats: [], kw: /varistor|\bmov\b|\b\d{2}d\d{3}k?\b/, ex: null,
      clave: function (q) { return 'MOV' + c3(q.vv); }, datos: function (q) { return { vv: q.vv }; },
      nombre: function (g) { return 'Varistor ' + fmt(g.vv, 'V'); }, valor: function (g) { return fmt(g.vv, 'V'); }, etq: function (g) { return 'Varistor de ' + fmt(g.vv, 'V') + ' a 1 mA'; },
      casa: function (f, g) {
        return buscaVal(f.vals, vOK, g.vv, 0.12) === 'si' ? res('si') : res('quiza', 'confirma el voltaje del varistor (el circuito pide ' + fmt(g.vv, 'V') + ' a 1 mA)');
      }
    }
  };
  var ORDEN = ['R', 'POT', 'NTC', 'C', 'L', 'SW', 'D', 'DZ', 'LED', 'Q', 'M', 'PUENTE', 'OA', 'REG', 'TL431', 'NE555', 'OPTO', 'TR', 'RLY', 'FUS', 'MOV', 'BAT'];
  var MAXS = { pot: 1, vmax: 1, imax: 1, pmax: 1, vth: 0 };

  function par(q, k) {
    var d = TIPOS[q.t] && TIPOS[q.t].p[k]; if (!d) return undefined;
    var v = q.p && q.p[k] !== undefined && q.p[k] !== null ? q.p[k] : d.def;
    return d.sel || d.bool ? v : (isFinite(v) ? +v : d.def);
  }
  function params(q) { var o = {}; Object.keys(TIPOS[q.t].p).forEach(function (k) { o[k] = par(q, k); }); return o; }

  /* ---------- agrupa las piezas del circuito ---------- */
  function agrupar(partes) {
    var grupos = {}, extras = {}, lista = [];
    (partes || []).forEach(function (q) {
      if (!q || !TIPOS[q.t]) return;
      if (q.t === 'V') {
        var pv = params(q), txt = pv.forma === 'cc' ? 'Fuente de alimentación de ' + fmt(pv.amp, 'V') + ' (continua)' : 'Generador o fuente de señal (' + pv.forma + ', ' + fmt(pv.amp, 'V') + ', ' + fmt(pv.f, 'Hz') + ')';
        extras[txt] = (extras[txt] || 0) + 1; return;
      }
      if (q.t === 'I') { extras['Fuente de corriente'] = (extras['Fuente de corriente'] || 0) + 1; return; }
      var df = DEF[q.t]; if (!df) return;
      var pr = params(q), k = df.clave(pr), dt = df.datos(pr), g = grupos[k];
      if (!g) { g = grupos[k] = { tipo: q.t, clave: k, n: 0, d: dt }; lista.push(g); }
      else Object.keys(dt).forEach(function (c) { if (MAXS[c] === 1 && dt[c] > g.d[c]) g.d[c] = dt[c]; if (c === 'polar' && dt[c]) g.d[c] = 1; });
      g.n++;
    });
    lista.sort(function (a, b) { return ORDEN.indexOf(a.tipo) - ORDEN.indexOf(b.tipo); });
    return { grupos: lista, extras: Object.keys(extras).map(function (t) { return (extras[t] > 1 ? extras[t] + ' × ' : '') + t; }) };
  }

  /* ---------- compara con el stock ---------- */
  function filasStock(stock) {
    var out = [];
    (Array.isArray(stock) ? stock : []).forEach(function (p, i) {
      if (!p || typeof p !== 'object') return;
      var n = parseInt(p.cantidad, 10); if (!isFinite(n) || n < 0) n = 0;
      var texto = String(p.nombre || '') + ' ' + String(p.valor || '');
      out.push({ i: i, p: p, id: p.id, n: n, nombre: String(p.nombre || '') + (p.valor && norm(p.nombre).indexOf(norm(p.valor)) < 0 ? ' · ' + p.valor : ''), ubic: String(p.ubicacion || ''), danada: p.estado === 'Dañada', buena: p.estado === 'Buena', nt: norm(texto), vals: valores(texto) });
    });
    return out;
  }
  function comparar(partes, stock) {
    var ag = agrupar(partes), filas = filasStock(stock), resto = {};
    filas.forEach(function (f) { resto[f.i] = f.danada ? 0 : f.n; });
    var items = [], cuenta = { ok: 0, poco: 0, revisar: 0, falta: 0 }, nPartes = 0;
    ag.grupos.forEach(function (g) {
      var df = DEF[g.tipo], datos = g.d, si = [], quiza = [], otras = [];
      nPartes += g.n;
      filas.forEach(function (f) {
        if (f.danada) return;
        var cand = (df.cats.indexOf(f.p.categoria) >= 0 || df.kw.test(f.nt)) && !(df.ex && df.ex.test(f.nt));
        if (!cand) return;
        var r = df.casa(f, datos);
        if (r.e === 'si') si.push({ f: f, mult: r.n || 1 });
        else if (r.e === 'quiza') quiza.push({ f: f, nota: r.nota });
        else otras.push(f);
      });
      /* primero las comprobadas como buenas, luego las sin probar */
      si.sort(function (a, b) { return (b.f.buena ? 1 : 0) - (a.f.buena ? 1 : 0) || b.f.n - a.f.n; });
      var disp = 0, tomado = 0, necesita = g.n, sinProbar = 0, filasOk = [];
      si.forEach(function (s) {
        var libre = resto[s.f.i] * s.mult; disp += libre;
        if (libre > 0) filasOk.push({ id: s.f.id, nombre: s.f.nombre, n: libre, estado: s.f.p.estado, ubic: s.f.ubic });
        var t = Math.min(necesita - tomado, libre);
        if (t > 0) { tomado += t; resto[s.f.i] -= Math.ceil(t / s.mult); if (!s.f.buena) sinProbar += t; }
      });
      var dudosas = quiza.filter(function (x) { return resto[x.f.i] > 0; }).map(function (x) { return { id: x.f.id, nombre: x.f.nombre, n: resto[x.f.i], nota: x.nota, ubic: x.f.ubic }; });
      var estado = disp >= necesita ? 'ok' : disp > 0 ? 'poco' : dudosas.length ? 'revisar' : 'falta';
      var destino = null;
      for (var j = 0; j < si.length; j++) { if (!si[j].f.danada) { destino = si[j].f.id; break; } }
      var alt = otras.filter(function (f) { return f.n > 0; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 3).map(function (f) { return { id: f.id, nombre: f.nombre, n: f.n }; });
      cuenta[estado]++;
      items.push({
        tipo: g.tipo, clave: g.clave, n: g.n, estado: estado, tengo: disp, falta: Math.max(0, necesita - disp),
        etq: df.etq(datos), nombre: df.nombre(datos), valor: norm(df.nombre(datos)).indexOf(norm(df.valor(datos))) >= 0 ? '' : df.valor(datos), categoria: df.cat,
        filas: filasOk, dudosas: dudosas, otras: alt, destino: destino, sinProbar: sinProbar, aviso: df.aviso ? df.aviso(datos) : ''
      });
    });
    return { items: items, extras: ag.extras, nPartes: nPartes, cuenta: cuenta };
  }

  /* texto para copiar o compartir */
  function textoFaltan(r, nombre) {
    var l = r.items.filter(function (x) { return x.estado === 'falta' || x.estado === 'poco'; }).map(function (x) {
      return '• ' + x.falta + ' × ' + x.etq + (x.estado === 'poco' ? ' (tengo ' + x.tengo + ' de ' + x.n + ')' : '');
    });
    return 'Me falta para «' + (nombre || 'el circuito') + '»:\n' + (l.length ? l.join('\n') : '• nada, ya tengo todo');
  }

  API.norm = norm; API.valores = valores; API.agrupar = agrupar; API.comparar = comparar; API.textoFaltan = textoFaltan;
  API.DEF = DEF; API.subDiodo = subDiodo; API.polar = polar; API.canalMos = canalMos; API.vzDe = vzDe; API.vRegDe = vRegDe; API.relNominal = relNominal;
  root.TLSIMSTOCK = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);

/* ---- ui_draw ---- */
/* =====================================================================
   SIMULADOR · DIBUJO (canvas 2D): símbolos de cada pieza, cuadrícula, cables
   Todo en unidades de cuadrícula; el llamador fija la transformación.
   ===================================================================== */
(function (root) {
  'use strict';
  var SIM = root.TLSIM, TIPOS = SIM.TIPOS, fmt = SIM.fmt;
  var PI = Math.PI;
  var LEDCOL = { rojo: '#ff3b4a', amarillo: '#ffd23b', verde: '#3bff7a', azul: '#4d86ff', blanco: '#f4f4ff' };

  /* ---------- colores desde las variables CSS del tema ---------- */
  function colores() {
    var cs = getComputedStyle(document.documentElement), g = function (n, d) { var v = cs.getPropertyValue(n).trim(); return v || d; };
    return {
      bg: g('--sim-bg', '#0a0818'), grid: g('--sim-grid', 'rgba(167,139,250,.18)'), wire: g('--sim-wire', '#5eead4'), part: g('--sim-part', '#ece8ff'),
      pin: g('--sim-pin', '#c4b5fd'), pos: g('--sim-pos', '#ff6b81'), neg: g('--sim-neg', '#60a5fa'), ok: g('--sim-ok', '#4ade80'), warn: g('--sim-warn', '#fbbf24'),
      text: g('--sim-text', '#ede9fb'), muted: g('--sim-muted', '#a198c0'), accent: g('--accent', '#a78bfa'),
      ch: [g('--sim-ch1', '#ffd84d'), g('--sim-ch2', '#4dff88'), g('--sim-ch3', '#4dd8ff'), g('--sim-ch4', '#ff4dd2')],
      mono: g('--mono', 'ui-monospace, Menlo, Consolas, monospace')
    };
  }
  function rgb(s) {
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
    if (m) { var h = m[1]; if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
    m = /rgba?\(([^)]+)\)/.exec(s); if (m) { var a = m[1].split(','); return [+a[0], +a[1], +a[2]]; }
    return [128, 128, 128];
  }
  function mezcla(a, b, t) { return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * t) + ',' + Math.round(a[1] + (b[1] - a[1]) * t) + ',' + Math.round(a[2] + (b[2] - a[2]) * t) + ')'; }
  /* color de un cable según su voltaje: neutro → rojo (+) / azul (−) */
  function colorV(c, v, vmax) {
    if (!c._rgb) c._rgb = { w: rgb(c.wire), p: rgb(c.pos), n: rgb(c.neg) };
    var t = Math.min(1, Math.abs(v) / (vmax || 1)); t = Math.pow(t, 0.75);
    return mezcla(c._rgb.w, v >= 0 ? c._rgb.p : c._rgb.n, t);
  }

  /* ---------- fondo y cuadrícula ---------- */
  function fondo(g, c, w, h, cam) {
    g.fillStyle = c.bg; g.fillRect(0, 0, w, h);
    var u = cam.z, paso = u < 11 ? 4 : (u < 17 ? 2 : 1), x0 = Math.floor(-cam.x / u / paso) * paso, y0 = Math.floor(-cam.y / u / paso) * paso;
    var x1 = Math.ceil((w - cam.x) / u), y1 = Math.ceil((h - cam.y) / u), x, y;
    g.fillStyle = c.grid; var r = u < 11 ? 1 : 1.3;
    for (x = x0; x <= x1; x += paso) for (y = y0; y <= y1; y += paso) g.fillRect(cam.x + x * u - r / 2, cam.y + y * u - r / 2, r, r);
  }

  /* ---------- utilidades de trazo ---------- */
  function flecha(g, x1, y1, x2, y2, t) {
    var a = Math.atan2(y2 - y1, x2 - x1), c = Math.cos(a), s = Math.sin(a);
    g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - t * c + t * 0.45 * s, y2 - t * s - t * 0.45 * c); g.lineTo(x2 - t * c - t * 0.45 * s, y2 - t * s + t * 0.45 * c); g.closePath(); g.fill();
  }
  function diodoEntre(g, ax, ay, bx, by, t) {
    var dx = bx - ax, dy = by - ay, L = Math.sqrt(dx * dx + dy * dy), ux = dx / L, uy = dy / L, mx = (ax + bx) / 2, my = (ay + by) / 2, h = 0.34;
    g.beginPath(); g.moveTo(mx - ux * h + uy * h, my - uy * h - ux * h); g.lineTo(mx - ux * h - uy * h, my - uy * h + ux * h); g.lineTo(mx + ux * h, my + uy * h); g.closePath(); g.stroke();
    g.beginPath(); g.moveTo(mx + ux * h + uy * h, my + uy * h - ux * h); g.lineTo(mx + ux * h - uy * h, my + uy * h + ux * h); g.stroke();
  }

  /* ---------- símbolos ---------- */
  function simbolo(g, q, K) {
    var t = q.t, p = K.p, c = K.c, u = K.u, I = K.i;
    function L() { g.beginPath(); for (var k = 0; k < arguments.length; k += 4) { g.moveTo(arguments[k], arguments[k + 1]); g.lineTo(arguments[k + 2], arguments[k + 3]); } g.stroke(); }
    function poli(pts, cerrar) { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (var k = 1; k < pts.length; k++) g.lineTo(pts[k][0], pts[k][1]); if (cerrar) g.closePath(); g.stroke(); }
    function texto(s, x, y, tam, col, al) {   /* texto que no gira con la pieza */
      g.save(); g.translate(x, y); g.rotate(-K.r * PI / 2); g.font = '700 ' + tam + 'px ' + c.mono; g.fillStyle = col || c.part; g.textAlign = al || 'center'; g.textBaseline = 'middle'; g.fillText(s, 0, 0); g.restore();
    }
    function zig(x0, x1, a) { var n = 6, dx = (x1 - x0) / n, k; g.beginPath(); g.moveTo(x0, 0); for (k = 0; k < n; k++) g.lineTo(x0 + dx * (k + 0.5), k % 2 ? a : -a); g.lineTo(x1, 0); g.stroke(); }
    function relleno(col) { g.save(); g.fillStyle = col; g.fill(); g.restore(); }
    var i0, im;
    switch (t) {
      case 'R': L(0, 0, 0.7, 0, 3.3, 0, 4, 0); zig(0.7, 3.3, 0.38); break;
      case 'POT': L(0, 0, 0.7, 0, 3.3, 0, 4, 0); zig(0.7, 3.3, 0.38); L(2, 2, 2, 0.5); g.fillStyle = c.part; flecha(g, 2, 1.1, 2, 0.42, 0.34); break;
      case 'NTC': L(0, 0, 0.7, 0, 3.3, 0, 4, 0); zig(0.7, 3.3, 0.38); poli([[0.7, 0.95], [1.1, 0.95], [3.2, -0.95]]); break;
      case 'C':
        L(0, 0, 1.75, 0, 2.25, 0, 4, 0); L(1.75, -0.85, 1.75, 0.85);
        if (p.polar) { g.beginPath(); g.arc(2.95, 0, 0.85, PI * 0.78, PI * 1.22); g.stroke(); texto('+', 1.3, -0.65, 0.55, c.part); } else L(2.25, -0.85, 2.25, 0.85);
        break;
      case 'L':
        L(0, 0, 0.7, 0, 3.3, 0, 4, 0);
        g.beginPath(); for (i0 = 0; i0 < 4; i0++) g.arc(0.7 + 0.325 + 0.65 * i0, 0, 0.325, PI, 2 * PI); g.stroke(); break;
      case 'D': L(0, 0, 1.4, 0, 2.6, 0, 4, 0); poli([[1.4, -0.65], [1.4, 0.65], [2.6, 0]], true); relleno('rgba(160,140,255,.15)'); L(2.6, -0.65, 2.6, 0.65); break;
      case 'DZ': L(0, 0, 1.4, 0, 2.6, 0, 4, 0); poli([[1.4, -0.65], [1.4, 0.65], [2.6, 0]], true); relleno('rgba(160,140,255,.15)'); poli([[2.9, -0.65], [2.6, -0.65], [2.6, 0.65], [2.3, 0.65]]); break;
      case 'LED':
        im = I ? Math.max(0, Math.min(1, (I[0] || 0) / (p.imax || 0.02))) : 0;
        var col = LEDCOL[p.color] || LEDCOL.rojo;
        if (im > 0.01) {
          var rg = g.createRadialGradient(2, 0, 0.2, 2, 0, 2.6); var a = Math.min(0.95, 0.25 + im * 0.7);
          rg.addColorStop(0, hexA(col, a)); rg.addColorStop(1, hexA(col, 0)); g.save(); g.fillStyle = rg; g.beginPath(); g.arc(2, 0, 2.6, 0, 2 * PI); g.fill(); g.restore();
        }
        L(0, 0, 1.4, 0, 2.6, 0, 4, 0); poli([[1.4, -0.65], [1.4, 0.65], [2.6, 0]], true); relleno(im > 0.01 ? hexA(col, 0.35 + im * 0.6) : 'rgba(160,140,255,.12)'); L(2.6, -0.65, 2.6, 0.65);
        g.save(); g.strokeStyle = col; g.fillStyle = col;
        L(1.7, -0.95, 2.4, -1.65); flecha(g, 2.0, -1.25, 2.4, -1.65, 0.3); L(2.3, -0.7, 3.0, -1.4); flecha(g, 2.6, -1.0, 3.0, -1.4, 0.3); g.restore(); break;
      case 'SW':
        L(0, 0, 1, 0, 3, 0, 4, 0); g.beginPath(); g.arc(1, 0, 0.13, 0, 2 * PI); g.fillStyle = c.part; g.fill(); g.beginPath(); g.arc(3, 0, 0.13, 0, 2 * PI); g.fill();
        if (p.cerrado) { g.save(); g.strokeStyle = c.ok; L(1, 0, 3, 0); g.restore(); } else L(1, 0, 2.8, -0.95); break;
      case 'MOV': L(0, 0, 1, 0, 3, 0, 4, 0); poli([[1, -0.42], [3, -0.42], [3, 0.42], [1, 0.42]], true); poli([[0.9, 0.95], [1.2, 0.95], [2.9, -0.95]]); break;
      case 'FUS':
        L(0, 0, 1, 0, 3, 0, 4, 0);
        if (K.estado && K.estado.fundido) { g.save(); g.strokeStyle = c.pos; poli([[1, -0.35], [3, -0.35], [3, 0.35], [1, 0.35]], true); L(1, 0, 1.8, 0, 2.2, 0, 3, 0); g.restore(); }
        else { poli([[1, -0.35], [3, -0.35], [3, 0.35], [1, 0.35]], true); L(1, 0, 3, 0); } break;
      case 'VM': case 'AM':
        L(0, 0, 1.1, 0, 2.9, 0, 4, 0); g.beginPath(); g.arc(2, 0, 0.9, 0, 2 * PI); g.stroke(); texto(t === 'VM' ? 'V' : 'A', 2, 0.04, 1.0, c.part); break;
      case 'V':
        L(0, 0, 0, 1.1, 0, 2.9, 0, 4); g.beginPath(); g.arc(0, 2, 0.9, 0, 2 * PI); g.stroke();
        if (!p.forma || p.forma === 'cc') { texto('+', 0, 1.55, 0.7, c.part); texto('−', 0, 2.5, 0.7, c.part); }
        else {
          g.save(); g.translate(0, 2); g.beginPath();
          if (p.forma === 'seno') { for (i0 = 0; i0 <= 20; i0++) { var xx = -0.55 + 1.1 * i0 / 20; g.lineTo(xx, -Math.sin(i0 / 20 * 2 * PI) * 0.35); } }
          else if (p.forma === 'triangular') { g.moveTo(-0.55, 0.3); g.lineTo(-0.28, -0.3); g.lineTo(0.28, 0.3); g.lineTo(0.55, -0.3); }
          else { g.moveTo(-0.55, 0.3); g.lineTo(-0.55, -0.3); g.lineTo(-0.1, -0.3); g.lineTo(-0.1, 0.3); g.lineTo(0.3, 0.3); g.lineTo(0.3, -0.3); g.lineTo(0.55, -0.3); }
          g.stroke(); g.restore(); texto('+', 0.6, 0.6, 0.5, c.part);
        } break;
      case 'BAT':
        L(0, 0, 0, 1.45, 0, 2.6, 0, 4); L(-0.65, 1.45, 0.65, 1.45); L(-0.32, 1.85, 0.32, 1.85); L(-0.65, 2.25, 0.65, 2.25); L(-0.32, 2.65, 0.32, 2.65);
        g.beginPath(); g.moveTo(0, 2.65); g.lineTo(0, 2.6); g.stroke(); texto('+', 0.55, 1.0, 0.55, c.part); break;
      case 'I':
        L(0, 0, 0, 1.1, 0, 2.9, 0, 4); g.beginPath(); g.arc(0, 2, 0.9, 0, 2 * PI); g.stroke(); L(0, 2.6, 0, 1.5); g.fillStyle = c.part; flecha(g, 0, 1.9, 0, 1.4, 0.38); break;
      case 'Q':
        g.save(); g.globalAlpha = 0.45; g.beginPath(); g.arc(1.3, 2, 1.62, 0, 2 * PI); g.stroke(); g.restore();
        L(0, 2, 0.7, 2); L(0.7, 1.2, 0.7, 2.8); poli([[2, 0], [2, 0.55], [0.7, 1.55]]); poli([[0.7, 2.45], [2, 3.45], [2, 4]]);
        g.fillStyle = c.part;
        if (p.tipo === 'PNP') flecha(g, 1.5, 3.07, 0.9, 2.6, 0.34); else flecha(g, 1.15, 2.8, 1.75, 3.27, 0.34); break;
      case 'M':
        L(0, 2, 0.7, 2); L(0.7, 1.15, 0.7, 2.85); L(1.05, 1.1, 1.05, 1.6); L(1.05, 1.75, 1.05, 2.25); L(1.05, 2.4, 1.05, 2.9);
        poli([[1.05, 1.35], [2, 1.35], [2, 0]]); poli([[1.05, 2.65], [2, 2.65], [2, 4]]); poli([[1.05, 2], [1.55, 2], [1.55, 2.65]]);
        g.fillStyle = c.part; if (p.tipo === 'P') flecha(g, 1.3, 2, 1.65, 2, 0.3); else flecha(g, 1.55, 2, 1.08, 2, 0.3); break;
      case 'OA':
        L(0, 1, 1, 1, 0, 3, 1, 3, 5, 2, 6, 2, 3, 0, 3, 1, 3, 4, 3, 3); poli([[1, 0], [1, 4], [5, 2]], true); relleno('rgba(160,140,255,.08)');
        texto('−', 1.45, 1, 0.75, c.part); texto('+', 1.45, 3, 0.75, c.part); texto('V+', 3, 1.55, 0.42, c.muted); texto('V−', 3, 2.5, 0.42, c.muted); break;
      case 'TR':
        L(0, 0, 1.2, 0, 1.2, 0.7, 1.2, 3.3, 1.2, 4, 0, 4, 4, 0, 2.8, 0, 2.8, 0.7, 2.8, 3.3, 2.8, 4, 4, 4);
        g.beginPath(); for (i0 = 0; i0 < 4; i0++) g.arc(1.2, 0.7 + 0.325 + 0.65 * i0, 0.325, PI * 1.5, PI * 0.5, true); g.stroke();
        g.beginPath(); for (i0 = 0; i0 < 4; i0++) g.arc(2.8, 0.7 + 0.325 + 0.65 * i0, 0.325, PI * 1.5, PI * 0.5, false); g.stroke();
        L(1.9, 0.5, 1.9, 3.5, 2.1, 0.5, 2.1, 3.5); break;
      case 'PUENTE':
        poli([[0, 2], [2, 0], [4, 2], [2, 4]], true); diodoEntre(g, 0, 2, 2, 0); diodoEntre(g, 4, 2, 2, 0); diodoEntre(g, 2, 4, 0, 2); diodoEntre(g, 2, 4, 4, 2);
        texto('~', 0.55, 2, 0.8, c.muted); texto('~', 3.45, 2, 0.8, c.muted); texto('+', 2, 0.55, 0.6, c.muted); texto('−', 2, 3.45, 0.6, c.muted); break;
      case 'REG':
        poli([[0, 0], [4, 0], [4, 3], [0, 3]], true); L(2, 3, 2, 3);
        texto('78xx', 2, 0.8, 0.62, c.part); texto(fmt(p.vout, 'V'), 2, 1.55, 0.55, c.ok); texto('IN', 0.45, 1, 0.4, c.muted, 'left'); texto('OUT', 3.55, 1, 0.4, c.muted, 'right'); texto('GND', 2, 2.6, 0.4, c.muted); break;
      case 'TL431':
        L(2, 0, 2, 1.4, 2, 2.8, 2, 4); poli([[1.4, 2.8], [2.6, 2.8], [2, 1.4]], true); relleno('rgba(160,140,255,.12)');
        poli([[1.4, 1.4], [2.6, 1.4]]); poli([[2.9, 1.1], [2.6, 1.4]]); L(0, 3, 1, 3, 1, 3, 1, 1.9);
        texto('K', 2.55, 0.35, 0.45, c.muted, 'left'); texto('A', 2.55, 3.65, 0.45, c.muted, 'left'); texto('REF', 0.1, 2.55, 0.38, c.muted, 'left'); break;
      case 'NE555':
        g.beginPath(); g.rect(0, 0, 6, 8); g.stroke(); texto('555', 3, 4, 1.1, c.part);
        var izq = ['RST', 'DIS', 'THR', 'TRIG'], der = ['VCC', 'OUT', 'CTRL', 'GND'];
        for (i0 = 0; i0 < 4; i0++) { texto(izq[i0], 0.35, 1 + 2 * i0, 0.42, c.muted, 'left'); texto(der[i0], 5.65, 1 + 2 * i0, 0.42, c.muted, 'right'); }
        if (K.estado && K.estado.salida !== undefined) { g.save(); g.fillStyle = K.estado.salida ? c.ok : c.muted; g.beginPath(); g.arc(3, 6.6, 0.28, 0, 2 * PI); g.fill(); g.restore(); } break;
      case 'OPTO':
        poli([[0, 0], [4, 0], [4, 4], [0, 4]], true); L(0, 0, 1, 0, 1, 0, 1, 1, 1, 2, 1, 4, 1, 4, 0, 4);
        poli([[0.55, 1], [1.45, 1], [1, 2]], true); L(0.55, 2, 1.45, 2);
        g.save(); g.setLineDash([0.18, 0.18]); L(2, 0.2, 2, 3.8); g.restore();
        g.fillStyle = c.part; L(1.55, 1.1, 2.45, 1.1); flecha(g, 1.9, 1.1, 2.5, 1.1, 0.26); L(1.55, 1.75, 2.45, 1.75); flecha(g, 1.9, 1.75, 2.5, 1.75, 0.26);
        L(2.8, 1.3, 2.8, 2.7); poli([[2.8, 1.7], [3.4, 1.2], [3.4, 0], [4, 0]]); poli([[2.8, 2.3], [3.4, 2.8], [3.4, 4], [4, 4]]); flecha(g, 3.0, 2.45, 3.4, 2.8, 0.3);
        im = I ? Math.max(0, Math.min(1, (I[0] || 0) / 0.02)) : 0; if (im > 0.02) { g.save(); g.fillStyle = hexA('#ff6b6b', 0.2 + 0.6 * im); g.beginPath(); g.arc(1, 1.5, 0.28, 0, 2 * PI); g.fill(); g.restore(); } break;
      case 'RLY': {
        poli([[0, 0], [6, 0], [6, 4], [0, 4]], true); L(0, 0, 1, 0, 1, 0, 1, 0.8, 1, 3.2, 1, 4, 1, 4, 0, 4); poli([[0.55, 0.8], [1.45, 0.8], [1.45, 3.2], [0.55, 3.2]], true);
        L(6, 2, 5.4, 2, 6, 0, 4.6, 0, 4.6, 0, 4.6, 0.6, 6, 4, 4.6, 4, 4.6, 4, 4.6, 3.4);
        g.beginPath(); g.arc(5.4, 2, 0.12, 0, 2 * PI); g.fillStyle = c.part; g.fill();
        var cerr = K.estado && K.estado.cerrado;
        g.save(); if (cerr) g.strokeStyle = c.ok; L(5.4, 2, 4.7, cerr ? 0.7 : 3.3); g.restore();
        g.save(); g.setLineDash([0.16, 0.16]); L(1.5, 2, 5.0, 2); g.restore(); texto('NO', 3.9, 0.3, 0.38, c.muted, 'right'); texto('NC', 3.9, 3.7, 0.38, c.muted, 'right'); break; }
      case 'GND': L(0, 0, 0, 0.6, -0.8, 0.6, 0.8, 0.6, -0.5, 0.95, 0.5, 0.95, -0.2, 1.3, 0.2, 1.3); break;
      case 'SONDA': {
        var col2 = c.ch[(p.canal | 0 || 1) - 1] || c.ch[0];
        g.save(); g.strokeStyle = col2; L(0, 0, 0, -0.9); g.beginPath(); g.rect(0, -1.6, 2.5, 0.7); g.fillStyle = col2; g.fill(); g.stroke(); g.restore();
        texto('CH' + (p.canal | 0 || 1), 1.25, -1.25, 0.5, '#101010'); break; }
      default: g.beginPath(); g.rect(0, 0, 3, 3); g.stroke();
    }
  }
  function hexA(hex, a) { var c = rgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }

  /* ---------- una pieza completa (símbolo + etiquetas + marcas) ---------- */
  /* info: {p, i, estado, alerta, sel, lectura, x, y, r}   cam: {x,y,z}   doc: Doc */
  function pieza(g, doc, q, cam, c, info) {
    var u = cam.z, x = info.x === undefined ? q.x : info.x, y = info.y === undefined ? q.y : info.y, r = info.r === undefined ? q.r : info.r;
    var K = { p: info.p, c: c, u: u, r: r, i: info.i, estado: info.estado };
    g.save(); g.translate(cam.x + x * u, cam.y + y * u); g.rotate(r * PI / 2); g.scale(u, u);
    g.lineWidth = Math.max(1.4, Math.min(3, u * 0.085)) / u; g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = info.alerta ? (info.alerta === 'peligro' ? c.pos : c.warn) : c.part; g.fillStyle = c.part;
    simbolo(g, q, K);
    g.restore();
    var cj = doc.caja(q, x, y, r), px0 = cam.x + cj[0] * u, py0 = cam.y + cj[1] * u, px1 = cam.x + cj[2] * u, py1 = cam.y + cj[3] * u;
    /* alerta / selección */
    if (info.alerta || info.sel) {
      g.save(); g.lineWidth = 1.6; g.setLineDash(info.sel ? [5, 4] : []); g.strokeStyle = info.sel ? c.accent : (info.alerta === 'peligro' ? c.pos : c.warn);
      rr(g, px0 - 5, py0 - 5, px1 - px0 + 10, py1 - py0 + 10, 7); g.stroke(); g.restore();
    }
    /* etiquetas */
    if (u >= 9 && q.t !== 'GND') {
      var fs = Math.max(9, Math.min(13, u * 0.62)), vert = (px1 - px0) < (py1 - py0) * 0.75, cx = (px0 + px1) / 2, cy = (py0 + py1) / 2, ref = q.id, val = info.valor || '';
      g.save(); g.font = '700 ' + fs + 'px ' + c.mono; g.lineJoin = 'round'; g.lineWidth = 3; g.strokeStyle = c.bg;
      if (vert) {
        g.textAlign = 'left'; g.textBaseline = 'middle'; var lx = px1 + 7;
        halo(g, ref, lx, cy - fs * 0.6, c.accent); if (val) halo(g, val, lx, cy + fs * 0.7, c.text);
        if (info.lectura) halo(g, info.lectura, lx, cy + fs * 2.0, c.ok);
      } else {
        g.textAlign = 'center'; g.textBaseline = 'alphabetic';
        if ((px1 - px0) >= 5.5 * u) { g.textAlign = 'left'; halo(g, ref, px0 + 3, py0 - 6, c.accent); g.textAlign = 'center'; }   /* cajas anchas (op-amp, relé): la referencia a la izquierda no tapa los cables de los pines superiores */
        else halo(g, ref, cx, py0 - 6, c.accent);
        g.textBaseline = 'top'; if (val) halo(g, val, cx, py1 + 5, c.text); if (info.lectura) halo(g, info.lectura, cx, py1 + 5 + fs * 1.25, c.ok);
      }
      g.restore();
    }
  }
  function halo(g, s, x, y, col) { g.strokeText(s, x, y); g.fillStyle = col; g.fillText(s, x, y); }
  function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

  /* vista previa pequeña para la paleta */
  function miniatura(cv, t, c) {
    var dpr = Math.min(2, root.devicePixelRatio || 1), W = cv.clientWidth || 64, H = cv.clientHeight || 48;
    cv.width = W * dpr; cv.height = H * dpr;
    var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    var geo = root.TLSIMMODEL.GEO[t], b = geo.caja, w = b[2] - b[0] + 0.6, h = b[3] - b[1] + 1.2;
    var u = Math.min(W / (w + 0.4), H / (h + 0.2)); if (t === 'SONDA' || t === 'GND') u = Math.min(u, H / 3);
    var fake = { t: t, id: '', x: 0, y: 0, r: 0, p: {} }, p = SIM.defecto(t, {});
    g.save(); g.translate(W / 2 - (b[0] + b[2]) / 2 * u, H / 2 - (b[1] + b[3]) / 2 * u); g.scale(u, u);
    g.lineWidth = Math.max(1.2, u * 0.08) / u; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = c.part; g.fillStyle = c.part;
    simbolo(g, fake, { p: p, c: c, u: u, r: 0, i: null, estado: null }); g.restore();
  }

  var API = { colores: colores, colorV: colorV, fondo: fondo, pieza: pieza, miniatura: miniatura, rgb: rgb, hexA: hexA, LEDCOL: LEDCOL, rr: rr };
  root.TLSIMDRAW = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);

/* ---- ui_view ---- */
/* =====================================================================
   SIMULADOR · EDITOR TÁCTIL, SIMULACIÓN EN VIVO Y OSCILOSCOPIO
   (se carga solo al abrir el simulador: sim.js)
   ===================================================================== */
(function (root) {
  'use strict';
  var SIM = root.TLSIM, M = root.TLSIMMODEL, DR = root.TLSIMDRAW, TIPOS = SIM.TIPOS, fmt = SIM.fmt;
  var TL = root.TL || {};
  var el = TL.el || function (t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  var aviso = TL.aviso || function (m) { try { console.log(m); } catch (e) {} };
  var CLAVE_ACT = 'inventario_sim_v1', CLAVE_GUARD = 'inventario_sim_guardados_v1', CLAVE_AYUDA = 'inventario_sim_ayuda_v1';
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function $(id) { return document.getElementById(id); }

  var E = { doc: new M.Doc(), cam: { x: 40, y: 40, z: 22 }, sel: null, modo: 'mover', corriendo: false, nombre: 'Circuito nuevo', sucio: true, abierto: false, g: null, hoja: '', ac: false, vdiv: 0, vel: 1, ocultaOsc: true };
  var UI = { E: E, hojas: {} };
  var C = null, cv, g, W = 300, H = 300, dpr = 1, ov, raf = 0, ultimo = 0;
  var ptrs = {}, pinza = null;

  /* ---------------- estilos (solo se inyectan al abrir) ---------------- */
  var CSS = '' +
    '.sim-ov{position:fixed;left:0;top:0;width:100%;height:var(--vvh,100%);z-index:90;display:flex;flex-direction:column;background:var(--sim-bg);color:var(--text);font-family:inherit;overscroll-behavior:contain;touch-action:manipulation}' +
    '.sim-ov[hidden]{display:none}.sim-ov *{box-sizing:border-box}' +
    /* los avisos de la app (z-index 30) quedarían tapados por el simulador: mientras está abierto suben y se ponen arriba */
    'body.sim-on .toast{z-index:120;top:calc(116px + env(safe-area-inset-top));bottom:auto;transform:translate(-50%,-24px);opacity:0;transition:transform .25s,opacity .25s;width:max-content;max-width:92vw}body.sim-on .toast.show{transform:translate(-50%,0);opacity:1}' +
    '.sim-top{display:flex;align-items:center;gap:6px;padding:6px 8px;background:var(--chrome,var(--card));border-bottom:2px solid var(--accent-2);flex:0 0 auto}' +
    '.sim-top .tit{flex:1;min-width:0;line-height:1.15}.sim-top .tit b{display:block;font-family:var(--mono);font-size:13px;letter-spacing:.08em;text-transform:uppercase;white-space:nowrap}' +
    '.sim-top .tit small{display:block;color:var(--muted);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.sb{min-width:44px;min-height:44px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:var(--text);cursor:pointer;font:inherit;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:2px 8px;position:relative;box-shadow:0 2px 0 rgba(0,0,0,.35)}' +
    '.sb i{font-style:normal;font-size:17px;line-height:1}.sb span{font-size:10px;line-height:1.1;white-space:nowrap}' +
    '.sb:active{transform:translateY(1px);box-shadow:none}.sb[disabled]{opacity:.35}.sb.on{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent),0 0 12px rgba(var(--accent-rgb),.4)}' +
    '.sb.run{background:var(--grad);color:#fff;border-color:transparent;min-width:52px}.sb.run.on{background:var(--desguazado)}' +
    '.sb b{position:absolute;top:1px;right:1px;min-width:16px;height:16px;border-radius:8px;background:var(--pendiente);color:#000;font-size:10px;line-height:16px;text-align:center;padding:0 3px}.sb b:empty{display:none}.sb b.p{background:var(--desguazado);color:#fff}' +
    '.sim-tools{display:flex;gap:6px;padding:6px 8px;overflow-x:auto;background:var(--chrome,var(--card));border-bottom:1px solid var(--border);flex:0 0 auto;scrollbar-width:none}.sim-tools::-webkit-scrollbar{display:none}' +
    '.sim-lienzo{position:relative;flex:1 1 auto;min-height:120px;overflow:hidden}.sim-lienzo>canvas{position:absolute;left:0;top:0;touch-action:none;display:block}' +
    '.sim-info{position:absolute;left:8px;top:6px;right:8px;pointer-events:none;font-family:var(--mono);font-size:11px;color:var(--sim-muted);text-shadow:0 0 4px var(--sim-bg),0 0 4px var(--sim-bg);display:flex;flex-direction:column;gap:2px}' +
    '.sim-info .tip{color:var(--sim-text);font-size:12px}.sim-info .err{color:var(--sim-pos);font-size:12px}' +
    '.sim-zoom{position:absolute;right:6px;bottom:6px;display:flex;flex-direction:row;gap:4px;opacity:.92}.sim-zoom .sb{min-width:38px;min-height:38px;padding:0}.sim-zoom .sb i{font-size:19px}' +
    '.sim-osc{flex:0 0 auto;background:var(--sim-bg);border-top:2px solid var(--accent-2)}.sim-osc[hidden]{display:none}' +
    '.sim-osc canvas{display:block;width:100%;height:min(28vh,230px)}' +
    '.osc-ctl{display:flex;flex-wrap:wrap;gap:6px 10px;padding:6px 8px;align-items:center;background:var(--chrome,var(--card));font-size:11px;color:var(--muted)}' +
    '.osc-ctl label{display:inline-flex;align-items:center;gap:4px}.osc-ctl select{min-height:34px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font:inherit;font-size:12px;padding:0 4px}' +
    '.osc-ctl button{min-height:34px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font:inherit;font-size:12px;padding:0 10px}.osc-ctl button.on{border-color:var(--accent);color:var(--accent)}' +
    '.osc-med{display:flex;flex-wrap:wrap;gap:2px 12px;padding:2px 8px 6px;font-family:var(--mono);font-size:11px;background:var(--chrome,var(--card))}' +
    '.sim-hoja{position:absolute;left:0;right:0;bottom:0;max-height:62%;display:flex;flex-direction:column;background:var(--card);border-top:2px solid var(--accent);border-radius:16px 16px 0 0;box-shadow:0 -10px 30px rgba(0,0,0,.45);z-index:5}' +
    '.sim-hoja[hidden]{display:none}' +
    '.hj-cab{display:flex;align-items:center;gap:8px;padding:8px 10px 6px 14px;flex:0 0 auto}.hj-cab h3{margin:0;flex:1;min-width:0;font-size:15px;line-height:1.2}.hj-cab h3 small{display:block;color:var(--muted);font-weight:400;font-size:11px}' +
    '.hj-x{min-width:40px;min-height:40px;border-radius:10px;border:1px solid var(--border);background:var(--bg);color:var(--text);font-size:18px;cursor:pointer}' +
    '.hj-cuerpo{overflow-y:auto;padding:0 14px 14px;flex:1 1 auto;-webkit-overflow-scrolling:touch}' +
    '.sp-fila{margin:0 0 12px}.sp-fila>label{display:block;font-size:12px;color:var(--muted);margin-bottom:4px}' +
    '.sp-ctl{display:flex;gap:6px;align-items:center}.sp-in{flex:1;min-width:0;min-height:44px;border-radius:10px;border:1px solid var(--border);background:var(--bg);color:var(--display,var(--text));font-family:var(--mono);font-size:16px;padding:0 10px;text-align:center}' +
    '.sp-st{min-width:44px;min-height:44px;border-radius:10px;border:1px solid var(--border);background:var(--bg);color:var(--text);font-size:16px;cursor:pointer}' +
    '.sp-sl{width:100%;margin:8px 0 2px;accent-color:var(--accent);height:28px}.sp-fila small{display:block;color:var(--muted);font-size:11px}.sp-fila small.aj{color:var(--pendiente)}' +
    '.sp-chips{display:flex;flex-wrap:wrap;gap:6px}.sp-chip{min-height:38px;padding:0 12px;border-radius:19px;border:1px solid var(--border);background:var(--bg);color:var(--text);font:inherit;font-size:13px;cursor:pointer}.sp-chip.on{background:var(--accent-2);border-color:var(--accent);color:#fff}' +
    '.sp-tg{display:flex;align-items:center;gap:10px;min-height:44px;border:1px solid var(--border);border-radius:10px;padding:0 12px;background:var(--bg);cursor:pointer;width:100%;color:var(--text);font:inherit}.sp-tg .led{width:12px;height:12px;border-radius:50%;background:var(--muted)}.sp-tg.on .led{background:var(--terminado);box-shadow:0 0 8px var(--terminado)}' +
    '.sp-lec{background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:8px 10px;margin:0 0 12px;font-family:var(--mono);font-size:13px;color:var(--display,var(--text));display:flex;flex-wrap:wrap;gap:2px 14px}' +
    '.sp-desc{color:var(--muted);font-size:12px;margin:0 0 10px}.sp-acc{display:flex;gap:8px;margin:0 0 12px}.sp-acc button{flex:1;min-height:44px;border-radius:10px;border:1px solid var(--border);background:var(--bg);color:var(--text);font:inherit;cursor:pointer}' +
    '.pl-bus{width:100%;min-height:44px;border-radius:10px;border:1px solid var(--border);background:var(--bg);color:var(--text);font:inherit;padding:0 12px;margin:0 0 10px}' +
    '.pl-cat{font-family:var(--mono);font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--accent);margin:12px 0 6px}' +
    '.pl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px}.pl-it{min-width:0;overflow:hidden}' +
    '.pl-it{border:1px solid var(--border);background:var(--bg);color:var(--text);border-radius:10px;padding:6px 4px 6px;cursor:pointer;font:inherit;display:flex;flex-direction:column;align-items:center;gap:4px;min-height:84px}.pl-it canvas{width:60px;height:46px;display:block;flex:0 0 auto}.pl-it span{font-size:11px;line-height:1.15;text-align:center}' +
    '.ls-it{display:flex;gap:10px;align-items:center;border:1px solid var(--border);background:var(--bg);border-radius:12px;padding:10px 12px;margin:0 0 8px;width:100%;color:var(--text);font:inherit;text-align:left;cursor:pointer}.ls-it b{display:block;font-size:14px}.ls-it small{display:block;color:var(--muted);font-size:12px;margin-top:2px}.ls-it .n{font-family:var(--mono);font-size:11px;color:var(--accent);border:1px solid var(--border);border-radius:6px;padding:2px 6px;white-space:nowrap}.ls-it .x{margin-left:auto;font-size:17px}' +
    '.av-it{border-left:4px solid var(--pendiente);background:var(--bg);border-radius:8px;padding:8px 10px;margin:0 0 8px;font-size:13px}.av-it.p{border-color:var(--desguazado)}.av-it.i{border-color:var(--accent)}.av-it button{margin-top:6px;min-height:36px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font:inherit;padding:0 12px}' +
    '.pz-res{font-weight:600;font-size:13px;margin:0 0 10px}.pz-it{display:flex;gap:10px;align-items:flex-start;border:1px solid var(--border);border-left:4px solid var(--border);background:var(--bg);border-radius:10px;padding:9px 10px;margin:0 0 8px;cursor:pointer;color:var(--text)}div.pz-it{cursor:default}.pz-it.ok{border-left-color:var(--terminado)}.pz-it.poco{border-left-color:var(--pendiente)}.pz-it.revisar{border-left-color:var(--accent)}.pz-it.falta{border-left-color:var(--desguazado)}.pz-sp{width:22px;height:22px;flex:0 0 auto}.pz-it input{width:22px;height:22px;flex:0 0 auto;margin:1px 0 0;accent-color:var(--accent)}.pz-tx{min-width:0;flex:1}.pz-tx b{display:block;font-size:14px;overflow-wrap:anywhere}.pz-tx small{display:block;color:var(--muted);font-size:12px;margin-top:2px;overflow-wrap:anywhere}.pz-tx small.pz-st{color:var(--text)}.pz-tx small.pz-av{color:var(--pendiente)}.pz-pie{position:sticky;bottom:0;background:var(--card);padding:6px 0 2px;display:flex;gap:8px}.pz-pie .hj-btn{margin:0;text-align:center;padding:0 8px;flex:1;min-height:44px}.pz-pie .hj-btn.pri{flex:1.6}.pz-pie .hj-btn:disabled{opacity:.5}' +
    '.ay p{margin:0 0 8px;font-size:13px;line-height:1.4}.ay b{color:var(--accent)}.hj-btn{width:100%;min-height:46px;border-radius:10px;border:1px solid var(--border);background:var(--bg);color:var(--text);font:inherit;text-align:left;padding:0 14px;margin:0 0 8px;cursor:pointer}' +
    '.hj-btn.pri{background:var(--grad);border-color:transparent;color:#fff}.hj-btn.pel{border-color:var(--desguazado);color:var(--desguazado)}' +
    '@media (max-width:360px){.sb{min-width:42px;padding:2px 5px}.sb span{font-size:9.5px}.sim-top .tit b{font-size:12px}}' +
    '@media (min-width:700px){.sim-hoja{left:auto;width:420px;max-height:80%;border-radius:16px 0 0 0}}';
  function inyectarCSS() { if ($('simCSS')) return; var s = document.createElement('style'); s.id = 'simCSS'; s.textContent = CSS; document.head.appendChild(s); }

  /* ---------------- motor en vivo ---------------- */
  var mot = { s: null, firma: '', t: 0, vmax: 1, alertas: [], alertaDe: {}, avisos: [], error: '', vel: 0, _t0: 0, _s0: 0, estados: {} };
  var osc = { tdiv: 1e-3, N: 480, sub: 2, dtm: 0, cap: 0, buf: [], n: 0, nodos: [-1, -1, -1, -1], dibujo: null };
  function oscConf() { osc.dtm = osc.tdiv * 10 / osc.N; osc.cap = osc.N * 4; osc.buf = []; for (var k = 0; k < 4; k++) osc.buf.push(new Float32Array(osc.cap)); osc.n = 0; }
  oscConf();
  function oscNodos() { osc.nodos = [-1, -1, -1, -1]; E.doc.redes().sondas.forEach(function (s) { osc.nodos[s.canal - 1] = s.nodo; }); }
  function construirMotor() {
    var r = E.doc.redes(); mot.error = ''; mot.firma = r.firma; mot.t = 0; mot.estados = {};
    if (!r.netlist.elementos.length) { mot.s = null; mot.avisos = []; oscNodos(); oscConf(); return; }
    try { mot.s = SIM.crear(r.netlist, { inicio: 'dc' }); mot.avisos = mot.s.avisos.slice(); }
    catch (e) { mot.s = null; mot.error = 'No se pudo armar el circuito: ' + (e && e.message ? e.message : e); mot.avisos = []; }
    oscNodos(); oscConf(); mot.vmax = 1; E.sucio = true;
  }
  function sincronizar() { var r = E.doc.redes(); if (r.firma !== mot.firma) construirMotor(); }
  function muestrear() {
    var s = mot.s, k, nd;
    for (k = 0; k < 4; k++) { nd = osc.nodos[k]; osc.buf[k][osc.n % osc.cap] = nd >= 0 && nd < s.v.length ? s.v[nd] : 0; }
    osc.n++;
  }
  function avanzar(presupuesto, objetivo) {
    var s = mot.s, t0 = performance.now(), sub = s.lineal ? 1 : osc.sub, dts = osc.dtm / sub, k, pasos = 0;
    while (mot.t + osc.dtm <= objetivo) {
      for (k = 0; k < sub; k++) { if (s.paso(dts) === false || s.fallo) { E.corriendo = false; mot.error = 'El circuito no converge (t = ' + fmt(mot.t, 's') + '). Revisa cortocircuitos, bucles de fuentes o partes sin referencia.'; pintarBotones(); return; } }
      mot.t += osc.dtm; muestrear();
      if ((++pasos & 7) === 0 && performance.now() - t0 > presupuesto) break;
    }
  }
  function reiniciar() {
    if (mot.s) mot.s.reiniciar();
    mot.t = 0; mot.error = ''; osc.n = 0; E.sucio = true; mot.estados = {};
  }

  /* ---------------- selección ---------------- */
  function selParte() { return E.sel && E.sel.t === 'parte' ? E.doc.parte(E.sel.id) : null; }
  function seleccionar(s) { E.sel = s; E.sucio = true; pintarBotones(); }

  /* ---------------- cambios en el documento ---------------- */
  var tGuardar = 0;
  function guardarAhora() {
    var o = { doc: E.doc.serializar(), nombre: E.nombre, cam: E.cam, tdiv: osc.tdiv };
    lsSet(CLAVE_ACT, JSON.stringify(o));
  }
  function programarGuardado() { clearTimeout(tGuardar); tGuardar = setTimeout(guardarAhora, 700); }
  function cambio() {
    sincronizar(); E.sucio = true;
    if (E.sel && E.sel.t === 'parte' && !E.doc.parte(E.sel.id)) E.sel = null;
    if (E.sel && E.sel.t === 'cable') E.sel.ids = E.sel.ids.filter(function (i) { return E.doc.cable(i); }), E.sel.ids.length || (E.sel = null);
    pintarBotones(); programarGuardado(); if (UI.hojas.refrescar) UI.hojas.refrescar();
  }
  function poner(id, k, v) {
    var val = E.doc.setParam(id, k, v); if (val === undefined) return undefined;
    if (mot.s) mot.s.setParam(id, k, val);
    E.sucio = true; programarGuardado(); pintarBotones(); return val;
  }
  UI.cambio = cambio; UI.poner = poner; UI.seleccionar = seleccionar;

  /* ---------------- geometría de vista ---------------- */
  function aMundo(px, py) { return { x: (px - E.cam.x) / E.cam.z, y: (py - E.cam.y) / E.cam.z }; }
  function aPant(x, y) { return { x: E.cam.x + x * E.cam.z, y: E.cam.y + y * E.cam.z }; }
  function zoomEn(px, py, f) {
    var z0 = E.cam.z, z1 = Math.max(8, Math.min(56, z0 * f)), w = aMundo(px, py); E.cam.z = z1; E.cam.x = px - w.x * z1; E.cam.y = py - w.y * z1; E.camAuto = false; E.sucio = true;
  }
  function ajustar() {
    var d = E.doc, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    d.partes.forEach(function (q) { var b = d.caja(q); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1] - 1); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3] + 1.5); });
    d.cables.forEach(function (c) { x0 = Math.min(x0, c.x1, c.x2); x1 = Math.max(x1, c.x1, c.x2); y0 = Math.min(y0, c.y1, c.y2); y1 = Math.max(y1, c.y1, c.y2); });
    if (x0 > x1) { E.cam = { x: 40, y: 40, z: 22 }; E.sucio = true; return; }
    /* márgenes en casillas: las etiquetas cuelgan a la derecha de las piezas (≈ 4 casillas) */
    var X0 = x0 - 1.5, X1 = x1 + 4.5, Y0 = y0 - 1, Y1 = y1 + 1.5, w = X1 - X0, h = Y1 - Y0, mT = 34, mB = 12, mL = 12, mR = 12;   /* mT: deja libre la línea de estado */
    var z = Math.max(9, Math.min(34, Math.min((W - mL - mR) / w, (H - mT - mB) / h)));
    E.cam.z = z; E.cam.x = mL + (W - mL - mR) / 2 - (X0 + X1) / 2 * z; E.cam.y = mT + (H - mT - mB) / 2 - (Y0 + Y1) / 2 * z; E.sucio = true;
  }
  function centroVista() { var w = aMundo(W / 2, H * 0.4); return { x: Math.round(w.x), y: Math.round(w.y) }; }

  /* ---------------- detección de toques ---------------- */
  function golpe(px, py, tipo) {
    var d = E.doc, z = E.cam.z, rad = Math.max(tipo === 'touch' ? 20 : 12, z * 0.55), best = null, bd = 1e9, i, k, q, pn, sp, dd;
    for (i = 0; i < d.partes.length; i++) {
      q = d.partes[i]; pn = d.pines(q);
      for (k = 0; k < pn.length; k++) { sp = aPant(pn[k][0], pn[k][1]); dd = Math.hypot(sp.x - px, sp.y - py); if (dd < rad && dd < bd) { bd = dd; best = { t: 'pin', q: q, k: k, x: pn[k][0], y: pn[k][1] }; } }
    }
    if (best) return best;
    for (i = 0; i < d.cables.length; i++) {
      var c = d.cables[i], ends = [[c.x1, c.y1], [c.x2, c.y2]];
      for (k = 0; k < 2; k++) { sp = aPant(ends[k][0], ends[k][1]); dd = Math.hypot(sp.x - px, sp.y - py); if (dd < rad * 0.8 && dd < bd) { bd = dd; best = { t: 'extremo', x: ends[k][0], y: ends[k][1] }; } }
    }
    if (best) return best;
    var w = aMundo(px, py), mg = 0.3;
    for (i = d.partes.length - 1; i >= 0; i--) { q = d.partes[i]; var b = d.caja(q); if (w.x >= b[0] - mg && w.x <= b[2] + mg && w.y >= b[1] - mg && w.y <= b[3] + mg) return { t: 'parte', q: q }; }
    var tol = Math.max(10, rad * 0.5), mejor = null, md = 1e9;
    for (i = 0; i < d.cables.length; i++) {
      var cc = d.cables[i], a = aPant(cc.x1, cc.y1), b2 = aPant(cc.x2, cc.y2), ex = b2.x - a.x, ey = b2.y - a.y, L2 = ex * ex + ey * ey, t = L2 ? Math.max(0, Math.min(1, ((px - a.x) * ex + (py - a.y) * ey) / L2)) : 0;
      dd = Math.hypot(a.x + ex * t - px, a.y + ey * t - py); if (dd < tol && dd < md) { md = dd; mejor = cc; }
    }
    if (mejor) return { t: 'cable', c: mejor };
    return null;
  }
  function finSnap(px, py, tipo) {
    var h = golpe(px, py, tipo);
    if (h && (h.t === 'pin' || h.t === 'extremo')) return { x: h.x, y: h.y, iman: true };
    var w = aMundo(px, py); return { x: Math.round(w.x), y: Math.round(w.y) };
  }

  /* ---------------- dibujo ---------------- */
  var cacheJ = { v: -1, pts: [] };
  function uniones() {
    var d = E.doc; if (cacheJ.v === d.v + ':' + d.cables.length) return cacheJ.pts;
    var cuenta = new Map(), xy = new Map(), key = M.key;
    function inc(x, y) { var k = key(x, y); cuenta.set(k, (cuenta.get(k) || 0) + 1); xy.set(k, [x, y]); }
    d.cables.forEach(function (c) { inc(c.x1, c.y1); inc(c.x2, c.y2); });
    d.partes.forEach(function (q) { d.pines(q).forEach(function (p) { inc(p[0], p[1]); }); });
    var out = [];
    cuenta.forEach(function (n, k) {
      var p = xy.get(k), extra = 0;
      for (var i = 0; i < d.cables.length; i++) if (M.dentro(d.cables[i], p[0], p[1])) extra++;
      if (n + 2 * extra >= 3) out.push(p);
    });
    cacheJ = { v: d.v + ':' + d.cables.length, pts: out }; return out;
  }
  function paramsDe(q) { if (q._pv !== E.doc.v + ':' + (q._pn || 0)) { q._pc = SIM.defecto(q.t, q.p); q._pv = E.doc.v + ':' + (q._pn || 0); } return q._pc; }
  function dibujar() {
    var d = E.doc, r = d.redes(), s = mot.s, cam = E.cam, i, q;
    DR.fondo(g, C, W, H, cam);
    var mov = E.g && E.g.t === 'mover' && E.g.mov ? E.g : null, cables = mov ? d.cablesPrevia(mov.id, mov.nx, mov.ny, mov.r) : d.cables;
    g.lineCap = 'round'; g.lineJoin = 'round';
    var selc = E.sel && E.sel.t === 'cable' ? E.sel.ids : null;
    if (selc) { g.strokeStyle = C.accent; g.globalAlpha = 0.35; g.lineWidth = Math.max(7, cam.z * 0.4); selc.forEach(function (id) { var c = d.cable(id); if (c) { g.beginPath(); g.moveTo(cam.x + c.x1 * cam.z, cam.y + c.y1 * cam.z); g.lineTo(cam.x + c.x2 * cam.z, cam.y + c.y2 * cam.z); g.stroke(); } }); g.globalAlpha = 1; }
    g.lineWidth = Math.max(1.8, Math.min(4, cam.z * 0.11));
    for (i = 0; i < cables.length; i++) {
      var c = cables[i], nd = r.cableNodo[c.id];
      g.strokeStyle = (s && nd !== undefined && nd < s.v.length) ? DR.colorV(C, s.v[nd], mot.vmax) : C.wire;
      g.beginPath(); g.moveTo(cam.x + c.x1 * cam.z, cam.y + c.y1 * cam.z); g.lineTo(cam.x + c.x2 * cam.z, cam.y + c.y2 * cam.z); g.stroke();
    }
    var js = uniones(), rj = Math.max(2.6, cam.z * 0.14);
    g.fillStyle = C.wire; for (i = 0; i < js.length; i++) { g.beginPath(); g.arc(cam.x + js[i][0] * cam.z, cam.y + js[i][1] * cam.z, rj, 0, 6.2832); g.fill(); }
    for (i = 0; i < d.partes.length; i++) {
      q = d.partes[i];
      var p = paramsDe(q), info = { p: p, sel: E.sel && E.sel.t === 'parte' && E.sel.id === q.id, alerta: mot.alertaDe[q.id] };
      if (!q._val || q._vv !== d.v + ':' + (q._pn || 0)) { q._val = TIPOS[q.t].corto ? TIPOS[q.t].corto(p) : ''; q._vv = d.v + ':' + (q._pn || 0); }
      info.valor = q._val;
      if (s && s.i[q.id]) {
        info.i = s.i[q.id];
        if (q.t === 'NE555' || q.t === 'RLY' || q.t === 'FUS') info.estado = s.estado(q.id);
        if (q.t === 'VM') { var nn = r.pinNodo[q.id + ':0'], nm = r.pinNodo[q.id + ':1']; info.lectura = fmt(s.v[nn] - s.v[nm], 'V'); }
        if (q.t === 'AM') info.lectura = fmt(s.i[q.id][0], 'A');
      }
      if (mov && mov.id === q.id) { info.x = mov.nx; info.y = mov.ny; info.r = mov.r; }
      DR.pieza(g, d, q, cam, C, info);
    }
    /* pines */
    var al = {}; r.sinConectar.forEach(function (z) { al[M.key(z.x, z.y)] = 1; });
    var rp = Math.max(2.4, cam.z * 0.12);
    for (i = 0; i < d.partes.length; i++) {
      q = d.partes[i]; if (mov && mov.id === q.id) continue;
      var pn = d.pines(q);
      for (var k = 0; k < pn.length; k++) {
        var sx = cam.x + pn[k][0] * cam.z, sy = cam.y + pn[k][1] * cam.z;
        if (al[M.key(pn[k][0], pn[k][1])] && q.t !== 'GND') { g.strokeStyle = C.warn; g.lineWidth = 1.6; g.strokeRect(sx - rp, sy - rp, rp * 2, rp * 2); }
        else { g.fillStyle = C.pin; g.beginPath(); g.arc(sx, sy, rp * 0.8, 0, 6.2832); g.fill(); }
      }
    }
    /* cable en construcción */
    var gc = E.g && E.g.t === 'cable' && E.g.mov ? E.g : null;
    if (gc) {
      var segs = d.ruta(gc.x0, gc.y0, gc.x1, gc.y1, gc.h); g.strokeStyle = C.accent; g.lineWidth = Math.max(2, cam.z * 0.12); g.setLineDash([6, 4]);
      segs.forEach(function (sg) { g.beginPath(); g.moveTo(cam.x + sg[0] * cam.z, cam.y + sg[1] * cam.z); g.lineTo(cam.x + sg[2] * cam.z, cam.y + sg[3] * cam.z); g.stroke(); }); g.setLineDash([]);
      g.beginPath(); g.arc(cam.x + gc.x1 * cam.z, cam.y + gc.y1 * cam.z, gc.iman ? 9 : 5, 0, 6.2832); g.stroke();
    }
    if (E.marca) { g.strokeStyle = C.accent; g.lineWidth = 2; g.beginPath(); g.arc(cam.x + E.marca.x * cam.z, cam.y + E.marca.y * cam.z, 10, 0, 6.2832); g.stroke(); }
  }

  /* ---------------- osciloscopio ---------------- */
  var ocv, og, OW = 300, OH = 160;
  var TDIV = [1e-6, 2e-6, 5e-6, 1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 1e-2, 2e-2, 5e-2, 0.1, 0.2, 0.5, 1];
  var VDIV = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
  function mideOsc() {
    if (!ocv) return; var r = ocv.getBoundingClientRect(); if (r.width < 10) return;
    OW = r.width; OH = r.height; ocv.width = Math.round(OW * dpr); ocv.height = Math.round(OH * dpr); og = ocv.getContext('2d'); og.setTransform(dpr, 0, 0, dpr, 0, 0); E.sucio = true;
    if (E.camAuto && E.doc) ajustar();   /* mientras el usuario no mueva la vista, se mantiene el circuito encuadrado (rotación, teclado en pantalla…) */
  }
  function ventanaOsc() {
    /* devuelve {ini, N} del tramo a mostrar (con disparo en flanco ascendente del primer canal activo) */
    var N = osc.N, n = osc.n, cap = osc.cap, k0 = -1, k;
    for (k = 0; k < 4; k++) if (osc.nodos[k] >= 0) { k0 = k; break; }
    if (n < 2) return { ini: 0, N: N, n: 0, canal: k0 };
    var fin = n - N; if (fin < 0) return { ini: 0, N: N, n: n, canal: k0 };
    if (k0 < 0) return { ini: fin, N: N, n: N, canal: k0 };
    var b = osc.buf[k0], mn = 1e99, mx = -1e99, j, v;
    for (j = Math.max(0, n - N * 2); j < n; j++) { v = b[j % cap]; if (v < mn) mn = v; if (v > mx) mx = v; }
    var nivel = (mn + mx) / 2, min = Math.max(1, n - cap + 2);
    if (mx - mn > 1e-9) for (j = fin; j >= min; j--) { if (b[(j - 1) % cap] < nivel && b[j % cap] >= nivel) return { ini: j, N: N, n: N, canal: k0, nivel: nivel }; }
    return { ini: fin, N: N, n: N, canal: k0 };
  }
  function dibujarOsc() {
    if (!og || E.ocultaOsc) return;
    var w = OW, h = OH, G = og, i, k, N = osc.N, ven = ventanaOsc(), cap = osc.cap;
    G.fillStyle = C.bg; G.fillRect(0, 0, w, h);
    var mx0 = 6, my0 = 6, pw = w - 12, ph = h - 12;
    G.strokeStyle = C.grid; G.lineWidth = 1; G.beginPath();
    for (i = 0; i <= 10; i++) { var xx = mx0 + pw * i / 10; G.moveTo(xx, my0); G.lineTo(xx, my0 + ph); }
    for (i = 0; i <= 8; i++) { var yy = my0 + ph * i / 8; G.moveTo(mx0, yy); G.lineTo(mx0 + pw, yy); }
    G.stroke(); G.strokeStyle = C.muted; G.globalAlpha = 0.5; G.beginPath(); G.moveTo(mx0, my0 + ph / 2); G.lineTo(mx0 + pw, my0 + ph / 2); G.moveTo(mx0 + pw / 2, my0); G.lineTo(mx0 + pw / 2, my0 + ph); G.stroke(); G.globalAlpha = 1;
    var med = [], texto = [];
    for (k = 0; k < 4; k++) {
      if (osc.nodos[k] < 0) continue;
      var b = osc.buf[k], n = ven.n, mn = 1e99, mxv = -1e99, sum = 0, sq = 0, j;
      for (j = 0; j < n; j++) { var v = b[(ven.ini + j) % cap]; if (v < mn) mn = v; if (v > mxv) mxv = v; sum += v; sq += v * v; }
      if (!n) { mn = 0; mxv = 0; }
      var media = n ? sum / n : 0, vdiv;
      if (E.vdiv > 0) vdiv = E.vdiv; else {
        var amp = E.ac ? Math.max(Math.abs(mxv - media), Math.abs(mn - media)) : Math.max(Math.abs(mxv), Math.abs(mn)); amp = Math.max(amp, 1e-3);
        vdiv = VDIV[VDIV.length - 1]; for (i = 0; i < VDIV.length; i++) { if (amp <= VDIV[i] * 3.6) { vdiv = VDIV[i]; break; } }
      }
      var off = E.ac ? media : 0, sy = (ph / 8) / vdiv;
      G.strokeStyle = C.ch[k]; G.lineWidth = 1.8; G.lineJoin = 'round'; G.beginPath();
      for (j = 0; j < n; j++) {
        var xv = mx0 + pw * j / (N - 1), yv = my0 + ph / 2 - ((b[(ven.ini + j) % cap] - off) * sy); yv = Math.max(my0 - 2, Math.min(my0 + ph + 2, yv));
        if (j === 0) G.moveTo(xv, yv); else G.lineTo(xv, yv);
      }
      G.stroke();
      G.fillStyle = C.ch[k]; G.beginPath(); var y0 = my0 + ph / 2 + off * sy; y0 = Math.max(my0, Math.min(my0 + ph, y0)); G.moveTo(mx0, y0 - 4); G.lineTo(mx0 + 7, y0); G.lineTo(mx0, y0 + 4); G.closePath(); G.fill();
      texto.push([k, fmt(vdiv, 'V') + '/div']);
      /* frecuencia por cruces de la mitad */
      var lvl = (mn + mxv) / 2, cr = [], jj;
      for (jj = 1; jj < n; jj++) { var a = b[(ven.ini + jj - 1) % cap], c2 = b[(ven.ini + jj) % cap]; if (a < lvl && c2 >= lvl && mxv - mn > 1e-6) cr.push(jj - 1 + (lvl - a) / (c2 - a)); }
      var f = cr.length >= 2 ? (cr.length - 1) / ((cr[cr.length - 1] - cr[0]) * osc.dtm) : 0;
      med.push({ k: k, max: mxv, min: mn, pp: mxv - mn, dc: media, rms: n ? Math.sqrt(sq / n) : 0, f: f });
    }
    G.font = '700 10px ' + C.mono; G.textBaseline = 'top';
    texto.forEach(function (tx, i2) { G.fillStyle = C.ch[tx[0]]; G.textAlign = 'left'; G.fillText('CH' + (tx[0] + 1) + ' ' + tx[1], mx0 + 4 + i2 * 96, my0 + 3); });
    G.fillStyle = C.muted; G.textAlign = 'right'; G.fillText(fmt(osc.tdiv, 's') + '/div', mx0 + pw - 3, my0 + ph - 13);
    if (!med.length) { G.fillStyle = C.muted; G.textAlign = 'center'; G.textBaseline = 'middle'; G.font = '12px ' + C.mono; G.fillText('Conecta una sonda', w / 2, h / 2 - 9); G.fillText('(Medición › Sonda) a un punto', w / 2, h / 2 + 8); G.fillText('del circuito para verlo aquí', w / 2, h / 2 + 25); }
    pintarMedidas(med);
  }
  function pintarMedidas(med) {
    var d = $('oscMed'); if (!d) return;
    var h = '';
    med.forEach(function (m) { h += '<span style="color:' + C.ch[m.k] + '">CH' + (m.k + 1) + ' Vpp ' + fmt(m.pp, 'V') + ' · Vdc ' + fmt(m.dc, 'V') + ' · Vef ' + fmt(m.rms, 'V') + (m.f ? ' · ' + fmt(m.f, 'Hz') : '') + '</span>'; });
    if (d._h !== h) { d._h = h; d.innerHTML = h; }
  }

  /* ---------------- bucle ---------------- */
  var tLento = 0, nAv = -1;
  function bucle(ts) {
    if (!E.abierto) return;
    raf = requestAnimationFrame(bucle);
    var dtr = Math.min(60, ts - (ultimo || ts)); ultimo = ts;
    var s = mot.s;
    if (E.corriendo && s) {
      var obj = E.vel > 0 ? mot.t + dtr / 1000 * E.vel : Infinity, t0 = performance.now(), tsim0 = mot.t;
      avanzar(8, E.vel > 0 ? Math.max(obj, mot.t + osc.dtm) : mot.t + 1e9);
      mot._acc = (mot._acc || 0) + (mot.t - tsim0); mot._real = (mot._real || 0) + dtr;
      E.sucio = true;
    }
    if (ts - tLento > 250) {
      tLento = ts;
      if (s) {
        var mx = 0.5, nT = s.v.length; for (var i = 0; i < nT; i++) { var a = Math.abs(s.v[i]); if (a > mx) mx = a; } mot.vmax = mx;
        mot.alertas = s.alertas(); mot.alertaDe = {}; mot.alertas.forEach(function (al) { if (mot.alertaDe[al.id] !== 'peligro') mot.alertaDe[al.id] = al.nivel; });
      } else { mot.alertas = []; mot.alertaDe = {}; }
      if (mot._real > 400) { mot.vel = mot._acc / (mot._real / 1000); mot._acc = 0; mot._real = 0; }
      pintarInfo(); pintarBotones(); if (UI.hojas.lectura) UI.hojas.lectura();
    }
    if (E.sucio) { E.sucio = E.corriendo; dibujar(); dibujarOsc(); }
  }
  function pintarInfo() {
    var d = $('simInfo'); if (!d) return;
    var r = E.doc.redes(), h = '';
    if (mot.error) h += '<div class="err">' + esc(mot.error) + '</div>';
    else if (!E.doc.partes.length) h += '<div class="tip">Toca «＋ Pieza» para empezar, o abre un ejemplo desde ⋯</div>';
    else {
      var est = (E.corriendo ? '▶ ' : '⏸ ') + 't = ' + fmt(mot.t, 's');
      if (E.corriendo && mot.vel) est += ' · ×' + (mot.vel >= 100 ? '100+' : String(+mot.vel.toPrecision(2)).replace('.', ','));
      h += '<div>' + est + ' · ' + E.doc.partes.length + ' piezas</div>';
    }
    if (E.nodoTxt && performance.now() < E.nodoHasta) h += '<div class="tip">' + esc(E.nodoTxt) + '</div>';
    if (d._h !== h) { d._h = h; d.innerHTML = h; }
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  UI.esc = esc;
  function pintarBotones() {
    if (!ov) return;
    var d = E.doc, sel = E.sel, set = function (a, on, dis) { var b = ov.querySelector('[data-a="' + a + '"]'); if (!b) return; if (on !== undefined) b.classList.toggle('on', !!on); if (dis !== undefined) b.disabled = !!dis; };
    set('cable', E.modo === 'cable'); set('deshacer', undefined, !d.puedeDeshacer()); set('rehacer', undefined, !d.puedeRehacer());
    set('rotar', undefined, !(sel && sel.t === 'parte')); set('duplicar', undefined, !(sel && sel.t === 'parte')); set('borrar', undefined, !sel); set('osc', !E.ocultaOsc);
    var run = ov.querySelector('[data-a="run"]'); run.classList.toggle('on', E.corriendo); run.querySelector('i').textContent = E.corriendo ? '⏸' : '▶'; run.querySelector('span').textContent = E.corriendo ? 'Pausa' : 'Simular';
    var r = d.redes(), nav = r.avisos.length + mot.avisos.length + mot.alertas.length + (r.sinConectar.filter(function (z) { return d.parte(z.id).t !== 'SONDA'; }).length ? 1 : 0), b = $('simNAv');
    var peligro = mot.alertas.some(function (a) { return a.nivel === 'peligro'; });
    b.textContent = nav ? String(nav) : ''; b.classList.toggle('p', peligro);
    var nom = $('simNombre'); if (nom && nom.textContent !== E.nombre) nom.textContent = E.nombre;
  }

  /* ---------------- gestos ---------------- */
  function posPuntero(e) { var r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function nodoInfo(x, y) {
    var nd = E.doc.nodoEn(x, y); E.marca = { x: x, y: y }; E.nodoHasta = performance.now() + 3500;
    if (!mot.s) E.nodoTxt = 'Punto (' + x + ', ' + y + ')';
    else if (nd < 0) E.nodoTxt = 'Punto sin conexión';
    else E.nodoTxt = (nd === 0 ? 'Tierra (0 V)' : 'Nodo ' + nd + ' · ' + fmt(mot.s.v[nd], 'V'));
    E.sucio = true; setTimeout(function () { E.marca = null; E.sucio = true; }, 1400);
  }
  function alPulsar(e) {
    if (e.button > 0 && e.pointerType === 'mouse') return;
    try { cv.setPointerCapture(e.pointerId); } catch (x) {}
    var p = posPuntero(e); ptrs[e.pointerId] = { x: p.x, y: p.y, tipo: e.pointerType };
    var ids = Object.keys(ptrs);
    if (ids.length === 2) { var a = ptrs[ids[0]], b = ptrs[ids[1]]; pinza = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: E.cam.z, c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, w0: aMundo((a.x + b.x) / 2, (a.y + b.y) / 2) }; E.g = null; return; }
    if (ids.length > 2) return;
    var h = golpe(p.x, p.y, e.pointerType), g0 = { sx: p.x, sy: p.y, t0: performance.now(), mov: false, tipo: e.pointerType, h: h };
    if (h && (h.t === 'pin' || h.t === 'extremo')) { g0.t = 'cable'; g0.x0 = h.x; g0.y0 = h.y; g0.x1 = h.x; g0.y1 = h.y; g0.h = true; g0.iman = true; }
    else if (E.modo === 'cable') { var w = aMundo(p.x, p.y), sx = Math.round(w.x), sy = Math.round(w.y); g0.t = 'cable'; g0.x0 = sx; g0.y0 = sy; g0.x1 = sx; g0.y1 = sy; g0.h = true; }
    else if (h && h.t === 'parte') { var q = h.q; g0.t = 'mover'; g0.id = q.id; g0.ox = q.x; g0.oy = q.y; g0.nx = q.x; g0.ny = q.y; g0.r = q.r; }
    else { g0.t = 'pan'; g0.cx = E.cam.x; g0.cy = E.cam.y; }
    E.g = g0;
  }
  function alMover(e) {
    var p = ptrs[e.pointerId]; if (!p) return; var q = posPuntero(e); p.x = q.x; p.y = q.y;
    var ids = Object.keys(ptrs);
    if (ids.length === 2 && pinza) {
      var a = ptrs[ids[0]], b = ptrs[ids[1]], c1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z1 = Math.max(8, Math.min(56, pinza.z0 * Math.hypot(a.x - b.x, a.y - b.y) / pinza.d0));
      E.cam.z = z1; E.cam.x = c1.x - pinza.w0.x * z1; E.cam.y = c1.y - pinza.w0.y * z1; E.camAuto = false; E.sucio = true; return;
    }
    var G = E.g; if (!G) return;
    var dx = q.x - G.sx, dy = q.y - G.sy;
    if (!G.mov && Math.hypot(dx, dy) > (G.tipo === 'touch' ? 9 : 5)) G.mov = true;
    if (!G.mov) return;
    if (G.t === 'pan') { E.cam.x = G.cx + dx; E.cam.y = G.cy + dy; E.camAuto = false; }
    else if (G.t === 'mover') { G.nx = G.ox + Math.round(dx / E.cam.z); G.ny = G.oy + Math.round(dy / E.cam.z); }
    else if (G.t === 'cable') { var s = finSnap(q.x, q.y, G.tipo); G.x1 = s.x; G.y1 = s.y; G.iman = !!s.iman; G.h = Math.abs(dx) >= Math.abs(dy); }
    E.sucio = true;
  }
  function alSoltar(e) {
    var p = ptrs[e.pointerId]; delete ptrs[e.pointerId];
    if (pinza) { if (Object.keys(ptrs).length < 2) pinza = null; E.g = null; return; }
    var G = E.g; E.g = null; if (!G || !p) return;
    var d = E.doc;
    if (G.t === 'mover') {
      var q = d.parte(G.id); if (!q) return;
      if (G.mov) { if (d.ubicar(G.id, G.nx, G.ny, G.r)) cambio(); else E.sucio = true; }
      else {
        if (E.corriendo && q.t === 'SW') { poner(q.id, 'cerrado', !paramsDe(q).cerrado); if (UI.hojas.refrescar) UI.hojas.refrescar(); return; }
        seleccionar({ t: 'parte', id: q.id }); if (UI.hojas.abrir) UI.hojas.abrir('parte');
      }
    } else if (G.t === 'cable') {
      if (G.mov) { if (G.x1 !== G.x0 || G.y1 !== G.y0) { var nuevos = d.agregarCable(G.x0, G.y0, G.x1, G.y1, false, G.h); if (nuevos.length) cambio(); } E.sucio = true; }
      else { nodoInfo(G.x0, G.y0); if (E.modo !== 'cable' && G.h !== undefined) { /* toque sobre un pin */ } }
    } else if (G.t === 'pan') {
      if (!G.mov) {
        var h = G.h;
        if (h && h.t === 'cable') { seleccionar({ t: 'cable', ids: d.tramo(h.c.id).map(function (c) { return c.id; }) }); var w = aMundo(G.sx, G.sy); nodoInfo(Math.round(w.x), Math.round(w.y)); if (UI.hojas.cerrar) UI.hojas.cerrar(); }
        else { seleccionar(null); if (UI.hojas.cerrar) UI.hojas.cerrar(); }
      }
    }
  }
  function alCancelar(e) { delete ptrs[e.pointerId]; if (Object.keys(ptrs).length < 2) pinza = null; E.g = null; E.sucio = true; }

  /* ---------------- acciones ---------------- */
  function accion(a) {
    var d = E.doc, q = selParte();
    switch (a) {
      case 'piezas': UI.hojas.abrir('piezas'); break;
      case 'cable': E.modo = E.modo === 'cable' ? 'mover' : 'cable'; pintarBotones(); aviso(E.modo === 'cable' ? 'Modo cable: arrastra sobre la cuadrícula para dibujar cables' : 'Modo normal'); break;
      case 'deshacer': if (d.deshacer()) { seleccionar(null); cambio(); } break;
      case 'rehacer': if (d.rehacer()) { seleccionar(null); cambio(); } break;
      case 'rotar': if (q && d.rotar(q.id)) cambio(); break;
      case 'duplicar': if (q) { var n = d.duplicar(q.id); if (n) { seleccionar({ t: 'parte', id: n.id }); cambio(); } } break;
      case 'borrar':
        if (q) { d.eliminar(q.id); seleccionar(null); cambio(); if (UI.hojas.cerrar) UI.hojas.cerrar(); }
        else if (E.sel && E.sel.t === 'cable') { d.eliminarCables(E.sel.ids); seleccionar(null); cambio(); }
        break;
      case 'osc': E.ocultaOsc = !E.ocultaOsc; $('simOsc').hidden = E.ocultaOsc; setTimeout(function () { medir(); mideOsc(); }, 0); pintarBotones(); break;
      case 'avisos': UI.hojas.abrir('avisos'); break;
      case 'run': alternar(); break;
      case 'reset': reiniciar(); pintarBotones(); break;
      case 'menu': UI.hojas.abrir('menu'); break;
      case 'volver': cerrar(); break;
      case 'zmas': zoomEn(W / 2, H / 2, 1.25); break;
      case 'zmenos': zoomEn(W / 2, H / 2, 0.8); break;
      case 'ajustar': ajustar(); E.camAuto = true; break;
    }
  }
  function alternar() {
    if (E.corriendo) { E.corriendo = false; }
    else { sincronizar(); if (!mot.s) { aviso('Agrega piezas para simular'); return; } mot.error = ''; if (mot.s.fallo) { mot.s.fallo = false; } E.corriendo = true; }
    E.sucio = true; pintarBotones();
  }
  function agregarPieza(t) {
    var c = centroVista(), x = c.x - 2, y = c.y - 1, d = E.doc, hay = function (xx, yy) { return d.partes.some(function (q) { return q.x === xx && q.y === yy; }); }, k = 0;
    while (hay(x, y) && k++ < 12) { x += 2; y += 2; }
    var q = d.agregar(t, x, y, 0, null); if (!q) { aviso('Límite de piezas alcanzado'); return null; }
    seleccionar({ t: 'parte', id: q.id }); cambio(); return q;
  }
  UI.agregarPieza = agregarPieza; UI.accion = accion; UI.ajustar = ajustar;

  /* ---------------- carga / guardado ---------------- */
  function cargarDoc(json, nombre, o) {
    o = o || {};
    E.doc.cargar(json); E.nombre = nombre || 'Circuito'; E.sel = null; E.g = null;
    if (o.tdiv && isFinite(o.tdiv) && o.tdiv >= 1e-6 && o.tdiv <= 100) { osc.tdiv = +o.tdiv; }
    E.sucio = true; construirMotor(); oscConf(); oscNodos(); sincTdiv();
    if (o.cam) { E.cam = { x: o.cam.x, y: o.cam.y, z: o.cam.z }; E.camAuto = false; } else { E.camAuto = true; ajustar(); setTimeout(function () { if (E.camAuto) ajustar(); }, 0); }
    pintarBotones(); programarGuardado();
  }
  function sincTdiv() { var s = $('oscT'); if (s) { var best = 0, i; for (i = 0; i < TDIV.length; i++) if (Math.abs(Math.log(TDIV[i] / osc.tdiv)) < Math.abs(Math.log(TDIV[best] / osc.tdiv))) best = i; s.value = String(best); } }
  function nuevo() { E.doc.limpiar(); E.nombre = 'Circuito nuevo'; E.sel = null; E.corriendo = false; construirMotor(); oscConf(); cambio(); E.cam = { x: 40, y: 40, z: 22 }; E.camAuto = false; }
  UI.cargarDoc = cargarDoc; UI.nuevo = nuevo; UI.guardarAhora = guardarAhora;

  /* ---------------- montaje del DOM ---------------- */
  function dom() {
    ov = document.createElement('div'); ov.id = 'simOv'; ov.className = 'sim-ov'; ov.hidden = true; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Simulador de circuitos');
    ov.innerHTML =
      '<header class="sim-top"><button class="sb" data-a="volver" aria-label="Volver"><i>←</i><span>Volver</span></button>' +
      '<div class="tit"><b>⚡ Simulador</b><small id="simNombre">Circuito nuevo</small></div>' +
      '<button class="sb" data-a="reset" aria-label="Reiniciar simulación"><i>⟲</i><span>Reiniciar</span></button>' +
      '<button class="sb run" data-a="run" aria-label="Simular"><i>▶</i><span>Simular</span></button>' +
      '<button class="sb" data-a="menu" aria-label="Menú"><i>⋯</i><span>Menú</span></button></header>' +
      '<div class="sim-tools" role="toolbar" aria-label="Herramientas">' +
      '<button class="sb" data-a="piezas"><i>＋</i><span>Pieza</span></button><button class="sb" data-a="cable"><i>〰</i><span>Cable</span></button>' +
      '<button class="sb" data-a="deshacer"><i>↶</i><span>Atrás</span></button><button class="sb" data-a="rehacer"><i>↷</i><span>Rehacer</span></button>' +
      '<button class="sb" data-a="rotar"><i>⟳</i><span>Rotar</span></button><button class="sb" data-a="duplicar"><i>⧉</i><span>Copiar</span></button>' +
      '<button class="sb" data-a="borrar"><i>🗑</i><span>Borrar</span></button><button class="sb" data-a="osc"><i>📈</i><span>Osciloscopio</span></button>' +
      '<button class="sb" data-a="avisos"><i>⚠</i><span>Avisos</span><b id="simNAv"></b></button></div>' +
      '<div class="sim-lienzo" id="simLz"><canvas id="simCv" aria-label="Esquema del circuito"></canvas><div class="sim-info" id="simInfo"></div>' +
      '<div class="sim-zoom"><button class="sb" data-a="zmas" aria-label="Acercar"><i>+</i></button><button class="sb" data-a="zmenos" aria-label="Alejar"><i>−</i></button><button class="sb" data-a="ajustar" aria-label="Ajustar a la pantalla"><i>⤢</i></button></div>' +
      '<div class="sim-hoja" id="simHoja" hidden></div></div>' +
      '<section class="sim-osc" id="simOsc" hidden><canvas id="simOscCv" aria-label="Osciloscopio"></canvas><div class="osc-ctl">' +
      '<label>Tiempo/div <select id="oscT" aria-label="Tiempo por división"></select></label><label>V/div <select id="oscV" aria-label="Voltios por división"></select></label>' +
      '<button id="oscAC" type="button">AC</button><label>Velocidad <select id="simVel" aria-label="Velocidad de simulación"><option value="0.1">×0,1</option><option value="1" selected>×1</option><option value="10">×10</option><option value="0">Máx.</option></select></label></div>' +
      '<div class="osc-med" id="oscMed"></div></section>';
    document.body.appendChild(ov);
    cv = $('simCv'); g = cv.getContext('2d'); ocv = $('simOscCv');
    ov.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-a]'); if (b && ov.contains(b) && !b.closest('#simHoja')) accion(b.getAttribute('data-a')); });
    cv.addEventListener('pointerdown', alPulsar); cv.addEventListener('pointermove', alMover); cv.addEventListener('pointerup', alSoltar); cv.addEventListener('pointercancel', alCancelar);
    cv.addEventListener('wheel', function (e) { e.preventDefault(); var p = posPuntero(e); zoomEn(p.x, p.y, e.deltaY < 0 ? 1.12 : 0.89); }, { passive: false });
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    var sT = $('oscT'), sV = $('oscV'), i;
    TDIV.forEach(function (t, k) { var o = document.createElement('option'); o.value = String(k); o.textContent = fmt(t, 's'); sT.appendChild(o); });
    var o0 = document.createElement('option'); o0.value = '0'; o0.textContent = 'Auto'; sV.appendChild(o0);
    VDIV.forEach(function (v) { var o = document.createElement('option'); o.value = String(v); o.textContent = fmt(v, 'V'); sV.appendChild(o); });
    sT.addEventListener('change', function () { osc.tdiv = TDIV[+sT.value]; oscConf(); E.sucio = true; programarGuardado(); });
    sV.addEventListener('change', function () { E.vdiv = +sV.value; E.sucio = true; });
    $('oscAC').addEventListener('click', function () { E.ac = !E.ac; $('oscAC').classList.toggle('on', E.ac); E.sucio = true; });
    $('simVel').addEventListener('change', function () { E.vel = +$('simVel').value; });
    sincTdiv();
    var rz = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function () { medir(); mideOsc(); }) : null; if (rz) { rz.observe($('simLz')); rz.observe(ocv); }
    root.addEventListener('resize', function () { if (E.abierto) { medir(); mideOsc(); } });
    if (root.visualViewport) { var vv = function () { if (E.abierto) { ov.style.setProperty('--vvh', root.visualViewport.height + 'px'); ov.style.top = root.visualViewport.offsetTop + 'px'; } }; root.visualViewport.addEventListener('resize', vv); root.visualViewport.addEventListener('scroll', vv); }
    document.addEventListener('keydown', function (e) {
      if (!E.abierto) return; var tag = (e.target && e.target.tagName) || '';
      if (e.key === 'Escape') { if (E.hoja) UI.hojas.cerrar(); else cerrar(); return; }
      if (/INPUT|SELECT|TEXTAREA/.test(tag)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { accion('borrar'); e.preventDefault(); }
      else if (e.key === 'r' || e.key === 'R') accion('rotar');
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { accion(e.shiftKey ? 'rehacer' : 'deshacer'); e.preventDefault(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { accion('rehacer'); e.preventDefault(); }
      else if (e.key === ' ') { alternar(); e.preventDefault(); }
    });
    if (root.MutationObserver) new MutationObserver(function () { C = DR.colores(); E.sucio = true; }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  function medir() {
    if (!cv) return; var r = $('simLz').getBoundingClientRect(); if (r.width < 10) return;
    dpr = Math.min(2, root.devicePixelRatio || 1); W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px';
    g.setTransform(dpr, 0, 0, dpr, 0, 0); E.sucio = true;
  }

  /* ---------------- abrir / cerrar ---------------- */
  var cerrando = false;
  function abrir(opc) {
    opc = opc || {}; inyectarCSS(); if (!ov) dom();
    C = DR.colores(); ov.hidden = false; E.abierto = true; document.body.style.overflow = 'hidden'; document.body.classList.add('sim-on');
    try { history.pushState({ v: 'herr', sim: 1 }, ''); } catch (e) {}
    medir(); mideOsc();
    if (!E.cargado) { E.cargado = true; restaurar(); }
    if (opc.ejemplo && UI.ejemplo) UI.ejemplo(opc.ejemplo);
    sincronizar(); pintarBotones(); ultimo = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(bucle);
    if (!lsGet(CLAVE_AYUDA)) { lsSet(CLAVE_AYUDA, '1'); setTimeout(function () { if (E.abierto) UI.hojas.abrir('ayuda'); }, 400); }
  }
  function terminar() {
    if (!E.abierto) return;
    E.abierto = false; E.corriendo = false; cancelAnimationFrame(raf); ov.hidden = true; document.body.style.overflow = ''; document.body.classList.remove('sim-on'); if (UI.hojas.cerrar) UI.hojas.cerrar(); guardarAhora();
    var f = UI.alCerrar; if (f) f();
  }
  function cerrar() {
    if (!E.abierto || cerrando) return;
    if (history.state && history.state.sim) { cerrando = true; try { history.back(); } catch (e) { terminar(); cerrando = false; return; } setTimeout(function () { terminar(); cerrando = false; }, 450); }
    else terminar();
  }
  root.addEventListener('popstate', function (e) { if (E.abierto && !(e.state && e.state.sim)) { terminar(); cerrando = false; } });
  function restaurar() {
    var j = null; try { j = JSON.parse(lsGet(CLAVE_ACT) || 'null'); } catch (e) {}
    if (j && j.doc && j.doc.partes && j.doc.partes.length) cargarDoc(j.doc, j.nombre || 'Circuito', { cam: j.cam && isFinite(j.cam.z) ? j.cam : undefined, tdiv: j.tdiv });
    else if (UI.ejemplo) UI.ejemplo('led', true);
  }
  UI.abrir = abrir; UI.cerrar = cerrar; UI.sincronizar = sincronizar; UI.construirMotor = construirMotor; UI.mot = mot; UI.osc = osc; UI.paramsDe = paramsDe; UI.TDIV = TDIV;
  UI.mostrarOsc = function (v) { E.ocultaOsc = !v; $('simOsc').hidden = !v; setTimeout(function () { medir(); mideOsc(); }, 0); pintarBotones(); };
  UI.setCorriendo = function (v) { E.corriendo = !!v; pintarBotones(); };
  UI.leerGuardados = function () { try { var a = JSON.parse(lsGet(CLAVE_GUARD) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
  UI.escribirGuardados = function (a) { return lsSet(CLAVE_GUARD, JSON.stringify(a)); };
  UI.centroVista = centroVista; UI.sincTdiv = sincTdiv; UI.pintarBotones = pintarBotones; UI.CLAVE_ACT = CLAVE_ACT; UI.CLAVE_GUARD = CLAVE_GUARD; UI.reiniciar = reiniciar; UI.alternar = alternar;
  UI.lsGet = lsGet; UI.lsSet = lsSet; UI.getC = function () { return C; };
  root.TLSIMUI = UI;
})(typeof window !== 'undefined' ? window : globalThis);

/* ---- ui_hojas ---- */
/* =====================================================================
   SIMULADOR · HOJAS INFERIORES: valores de la pieza, paleta, ejemplos, avisos, menú, guardados, ayuda
   ===================================================================== */
(function (root) {
  'use strict';
  var UI = root.TLSIMUI, SIM = root.TLSIM, M = root.TLSIMMODEL, DR = root.TLSIMDRAW, TIPOS = SIM.TIPOS, fmt = SIM.fmt, E = UI.E, H = UI.hojas, esc = UI.esc;
  var TL = root.TL || {};
  var el = TL.el || function (t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  var aviso = TL.aviso || function () {};
  function $(id) { return document.getElementById(id); }
  function btn(clase, txt, fn) { var b = el('button', clase, txt); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
  var SIU = { 'Ω': 1, 'V': 1, 'A': 1, 'F': 1, 'H': 1, 'W': 1, 'Hz': 1, 's': 1 };

  /* ---------- abrir / cerrar ---------- */
  var BUILD = {};
  H.abrir = function (tipo) {
    var d = $('simHoja'); E.hoja = tipo; d.hidden = false; d.textContent = '';
    BUILD[tipo](d);
    if (tipo === 'parte') asegurarVisible();
  };
  H.cerrar = function () { E.hoja = ''; var d = $('simHoja'); if (d) { d.hidden = true; d.textContent = ''; } };
  H.refrescar = function () {
    if (!E.hoja) return;
    if (E.hoja === 'parte') { if (!selParte()) { H.cerrar(); return; } if (!(document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('sp-in'))) H.abrir('parte'); }
    else if (E.hoja === 'avisos') H.abrir('avisos');
  };
  function selParte() { return E.sel && E.sel.t === 'parte' ? E.doc.parte(E.sel.id) : null; }
  function cab(d, titulo, sub) {
    var c = el('div', 'hj-cab'), h = el('h3', '', titulo); if (sub) { var s = el('small', '', sub); h.appendChild(s); }
    c.appendChild(h); var x = btn('hj-x', '✕', function () { if (E.hoja === 'parte') UI.seleccionar(null); H.cerrar(); }); x.setAttribute('aria-label', 'Cerrar'); c.appendChild(x); d.appendChild(c);
    var cu = el('div', 'hj-cuerpo'); d.appendChild(cu); return cu;
  }
  /* mantiene la pieza seleccionada por encima de la hoja */
  function asegurarVisible() {
    var q = selParte(); if (!q) return;
    setTimeout(function () {
      var hj = $('simHoja'), lz = $('simLz'); if (!hj || hj.hidden) return;
      var rb = lz.getBoundingClientRect(), rh = hj.getBoundingClientRect(); if (rh.width < rb.width * 0.9) return;   /* panel lateral en pantallas anchas */
      var libre = rh.top - rb.top, b = E.doc.caja(q), z = E.cam.z, y1 = E.cam.y + (b[3] + 1.8) * z, y0 = E.cam.y + (b[1] - 1.2) * z;
      if (y1 > libre) { E.cam.y -= (y1 - libre); E.sucio = true; }
      if (E.cam.y + (b[1] - 1.2) * z < 0) { E.cam.y = -(b[1] - 1.2) * z + 4; E.sucio = true; }
    }, 30);
  }

  /* ---------- lectura de la pieza (en vivo) ---------- */
  function lecturaPartes(q) {
    var s = UI.mot.s, r = E.doc.redes(), out = [], n = TIPOS[q.t].pines.length, k;
    if (!s || !s.i[q.id] && q.t !== 'SONDA' && q.t !== 'GND') return ['Pulsa «▶ Simular» para ver valores en vivo'];
    function V(k2) { var nd = r.pinNodo[q.id + ':' + k2]; return nd >= 0 && nd < s.v.length ? s.v[nd] : 0; }
    if (q.t === 'GND') return ['0 V (referencia)'];
    if (q.t === 'SONDA') return ['Nodo: ' + fmt(V(0), 'V')];
    if (n === 2) {
      out.push('V ' + fmt(V(0) - V(1), 'V'), 'I ' + fmt(s.i[q.id][0], 'A'));
      var p = s.potencia(q.id); out.push((q.t === 'V' || q.t === 'BAT' || q.t === 'I') ? (p < 0 ? 'entrega ' + fmt(-p, 'W') : 'recibe ' + fmt(p, 'W')) : 'P ' + fmt(Math.abs(p), 'W'));
    } else { for (k = 0; k < n; k++) out.push(TIPOS[q.t].pines[k] + ' ' + fmt(V(k), 'V')); }
    var st = s.estado(q.id); if (st && st.cerrado !== undefined) out.push(st.cerrado ? 'contactos cerrados' : 'contactos abiertos'); if (st && st.fundido) out.push('FUNDIDO');
    return out;
  }
  H.lectura = function () {
    if (E.hoja !== 'parte') return; var d = $('spLec'), q = selParte(); if (!d || !q) return;
    var t = lecturaPartes(q), h = t.map(function (x) { return '<span>' + esc(x) + '</span>'; }).join(''); if (d._h !== h) { d._h = h; d.innerHTML = h; }
  };

  /* ---------- parámetros ---------- */
  function txtNum(v, d) { if (v === null || v === undefined) return ''; if (SIU[d.u]) return fmt(v, d.u); var s = String(Number(v.toPrecision(4))).replace('.', ','); return d.u ? s + ' ' + d.u : s; }
  function leer(t) { var n = SIM.num(t); if (!isFinite(n)) { var m = /[+-]?\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?/.exec(String(t)); if (m) n = parseFloat(m[0].replace(',', '.')); } return n; }
  function modoSl(d) { if (d.log && d.min > 0) return 'log'; if (d.min >= 0 && d.max >= 50 && !d.paso) return 'cub'; return 'lin'; }
  function aSl(v, d) { var m = modoSl(d), x; if (v === null || v === undefined) v = d.min; v = Math.max(d.min, Math.min(d.max, v)); if (m === 'log') x = Math.log(v / d.min) / Math.log(d.max / d.min); else if (m === 'cub') x = Math.cbrt((v - d.min) / (d.max - d.min)); else x = (v - d.min) / (d.max - d.min); return Math.round(Math.max(0, Math.min(1, x)) * 1000); }
  function deSl(s, d) {
    var x = s / 1000, m = modoSl(d), v;
    if (m === 'log') v = d.min * Math.pow(d.max / d.min, x); else if (m === 'cub') v = d.min + (d.max - d.min) * x * x * x; else v = d.min + (d.max - d.min) * x;
    if (d.serie) v = M.serieE(v, d.serie); else v = Number(v.toPrecision(3));
    if (d.paso) v = Math.round(v / d.paso) * d.paso; return v;
  }
  var cacheSerie = {};
  function listaPasos(d) {
    if (d.opciones) return d.opciones.slice();
    var k = d.min + '|' + d.max + '|' + (d.serie || 'E24'); if (cacheSerie[k]) return cacheSerie[k];
    var base = d.serie === 'E12' ? [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2] : [1, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2, 2.2, 2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
    var out = [], dec, i, v; for (dec = Math.floor(Math.log10(d.min)) - 1; dec <= Math.ceil(Math.log10(d.max)); dec++) for (i = 0; i < base.length; i++) { v = Number((base[i] * Math.pow(10, dec)).toPrecision(3)); if (v >= d.min * 0.9999 && v <= d.max * 1.0001) out.push(v); }
    cacheSerie[k] = out; return out;
  }
  function siguiente(v, d, dir) {
    var L = listaPasos(d), i, best = 0; if (!L.length) return v;
    for (i = 0; i < L.length; i++) if (Math.abs(L[i] - v) < Math.abs(L[best] - v)) best = i;
    if (Math.abs(L[best] - v) > 1e-12 * Math.max(1, Math.abs(v))) { if (dir > 0 && L[best] < v) best++; else if (dir < 0 && L[best] > v) best--; else best += 0; if (best >= 0 && best < L.length && ((dir > 0 && L[best] > v) || (dir < 0 && L[best] < v))) return L[best]; }
    best = Math.max(0, Math.min(L.length - 1, best + dir)); return L[best];
  }
  function oculto(q, k, p) {
    if (q.t === 'V') { if (p.forma === 'cc' && (k === 'f' || k === 'duty' || k === 'fase' || k === 'offset')) return true; if ((p.forma === 'seno' || p.forma === 'triangular') && k === 'duty') return true; }
    return false;
  }
  function filaNum(q, k, d, p) {
    var f = el('div', 'sp-fila'), id = 'sp_' + k; var lb = el('label', '', d.etq + (d.u && !SIU[d.u] ? ' (' + d.u + ')' : '')); lb.setAttribute('for', id); f.appendChild(lb);
    var ctl = el('div', 'sp-ctl'), inp = el('input', 'sp-in'); inp.id = id; inp.type = 'text'; inp.setAttribute('inputmode', 'decimal'); inp.autocomplete = 'off'; inp.spellcheck = false;
    var pasos = !d.opcional && (d.serie || d.log || d.opciones), sl = null, nota = el('small', '', ''), ok0 = d.def;
    var cur = p[k];
    function mostrar(v) { inp.value = v === null ? '' : txtNum(v, d); if (sl) sl.value = String(aSl(v, d)); }
    function aplicar(v, desdeSl) {
      var val = UI.poner(q.id, k, v);
      if (val === undefined) { mostrar(UI.paramsDe(q)[k]); nota.className = 'aj'; nota.textContent = 'Valor no válido'; return; }
      cur = val; if (!desdeSl) mostrar(val); else inp.value = val === null ? '' : txtNum(val, d);
      if (typeof v === 'number' && val !== null && Math.abs(val - v) > 1e-12 * Math.abs(v || 1)) { nota.className = 'aj'; nota.textContent = 'Ajustado al rango realista (' + txtNum(d.min, d) + ' – ' + txtNum(d.max, d) + ')'; }
      else { nota.className = ''; nota.textContent = d.opcional ? 'Vacío = usar el valor de corriente continua' : 'Rango: ' + txtNum(d.min, d) + ' – ' + txtNum(d.max, d); }
      if (chips) chips.querySelectorAll('.sp-chip').forEach(function (c) { c.classList.toggle('on', +c.getAttribute('data-v') === val); });
      if (q.t === 'V' || q.t === 'C') { /* nada */ }
    }
    if (pasos) { var a = btn('sp-st', '◀', function () { aplicar(siguiente(cur, d, -1)); }); a.setAttribute('aria-label', 'Valor anterior'); ctl.appendChild(a); }
    ctl.appendChild(inp);
    if (pasos) { var b = btn('sp-st', '▶', function () { aplicar(siguiente(cur, d, 1)); }); b.setAttribute('aria-label', 'Valor siguiente'); ctl.appendChild(b); }
    f.appendChild(ctl);
    if (!d.opcional) {
      sl = el('input', 'sp-sl'); sl.type = 'range'; sl.min = '0'; sl.max = '1000'; sl.step = '1'; sl.setAttribute('aria-label', d.etq);
      sl.addEventListener('input', function () { aplicar(deSl(+sl.value, d), true); }); f.appendChild(sl);
    }
    var chips = null;
    if (d.opciones && d.opciones.length <= 13) {
      chips = el('div', 'sp-chips'); chips.style.marginTop = '6px';
      d.opciones.forEach(function (o) { var c = btn('sp-chip' + (o === cur ? ' on' : ''), txtNum(o, d), function () { aplicar(o); }); c.setAttribute('data-v', String(o)); chips.appendChild(c); });
      f.appendChild(chips);
    }
    nota.textContent = d.opcional ? 'Vacío = usar el valor de corriente continua' : 'Rango: ' + txtNum(d.min, d) + ' – ' + txtNum(d.max, d); f.appendChild(nota);
    if (d.opcional) inp.placeholder = 'automático';
    inp.addEventListener('change', function () {
      var t = inp.value.trim(); if (d.opcional && t === '') { aplicar(null); return; }
      var n = leer(t); if (!isFinite(n)) { mostrar(cur); nota.className = 'aj'; nota.textContent = 'Escribe un número, por ejemplo 4k7, 100n o 2,2M'; return; }
      aplicar(n);
    });
    inp.addEventListener('focus', function () { setTimeout(function () { try { inp.select(); } catch (e) {} }, 0); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') inp.blur(); });
    mostrar(cur); return f;
  }
  function filaSel(q, k, d, p) {
    var f = el('div', 'sp-fila'); f.appendChild(el('label', '', d.etq)); var ch = el('div', 'sp-chips');
    d.opciones.forEach(function (o) { ch.appendChild(btn('sp-chip' + (o === p[k] ? ' on' : ''), String(o), function () { UI.poner(q.id, k, o); UI.cambio(); })); });
    f.appendChild(ch); return f;
  }
  function filaBool(q, k, d, p) {
    var f = el('div', 'sp-fila'); var on = !!p[k], b = btn('sp-tg' + (on ? ' on' : ''), '', function () { UI.poner(q.id, k, !on); on = !on; b.classList.toggle('on', on); b.querySelector('b').textContent = on ? 'Sí' : 'No'; if (E.hoja === 'parte') H.lectura(); });
    var led = el('span', 'led'); b.appendChild(led); b.appendChild(el('span', '', d.etq)); var v = el('b', '', on ? 'Sí' : 'No'); v.style.marginLeft = 'auto'; b.appendChild(v); b.setAttribute('role', 'switch'); f.appendChild(b); return f;
  }
  BUILD.parte = function (d) {
    var q = selParte(); if (!q) { H.cerrar(); return; }
    var T = TIPOS[q.t], p = UI.paramsDe(q), cu = cab(d, q.id + ' · ' + T.nombre, T.desc), k;
    var lec = el('div', 'sp-lec'); lec.id = 'spLec'; cu.appendChild(lec);
    var acc = el('div', 'sp-acc'); acc.appendChild(btn('', '⟳ Rotar', function () { UI.accion('rotar'); })); acc.appendChild(btn('', '⧉ Copiar', function () { UI.accion('duplicar'); })); acc.appendChild(btn('', '🗑 Borrar', function () { UI.accion('borrar'); })); cu.appendChild(acc);
    var n = 0;
    for (k in T.p) {
      if (oculto(q, k, p)) continue; var df = T.p[k], fila; n++;
      if (df.bool) fila = filaBool(q, k, df, p); else if (df.sel) { fila = filaSel(q, k, df, p); if (q.t === 'V' && k === 'forma') { var ch = fila.querySelectorAll('.sp-chip'); Array.prototype.forEach.call(ch, function (c) { c.addEventListener('click', function () { setTimeout(function () { H.abrir('parte'); }, 0); }); }); } }
      else if (df.opciones && df.opciones.length && typeof df.opciones[0] === 'number' && q.t === 'SONDA') fila = filaSel2(q, k, df, p);
      else fila = filaNum(q, k, df, p);
      cu.appendChild(fila);
    }
    if (!n) cu.appendChild(el('p', 'sp-desc', 'Esta pieza no tiene valores que ajustar.'));
    if (!T.editor) cu.appendChild(el('p', 'sp-desc', 'Modelo genérico aproximado: sirve para entender el comportamiento y comparar valores; no reproduce las curvas de un componente comercial concreto.'));
    H.lectura();
  };
  function filaSel2(q, k, d, p) {   /* canal de la sonda: opciones numéricas */
    var f = el('div', 'sp-fila'); f.appendChild(el('label', '', d.etq)); var ch = el('div', 'sp-chips');
    d.opciones.forEach(function (o) { var c = btn('sp-chip' + (o === p[k] ? ' on' : ''), 'CH' + o, function () { UI.poner(q.id, k, o); UI.cambio(); }); c.style.borderColor = UI.getC().ch[o - 1]; ch.appendChild(c); });
    f.appendChild(ch); return f;
  }

  /* ---------- paleta ---------- */
  BUILD.piezas = function (d) {
    var cu = cab(d, 'Agregar pieza', 'Toca una pieza: aparece en el centro; arrástrala a su sitio');
    var bus = el('input', 'pl-bus'); bus.type = 'search'; bus.placeholder = 'Buscar (resistencia, LED, 555, relé…)'; bus.setAttribute('aria-label', 'Buscar pieza'); cu.appendChild(bus);
    var cont = el('div'); cu.appendChild(cont);
    function norm(s) { return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
    function pintar() {
      var q = norm(bus.value.trim()); cont.textContent = ''; var cvs = [];
      M.CATALOGO.forEach(function (cat) {
        var its = cat.items.filter(function (t) { return !q || norm(TIPOS[t].nombre + ' ' + t + ' ' + TIPOS[t].desc).indexOf(q) >= 0; }); if (!its.length) return;
        cont.appendChild(el('div', 'pl-cat', cat.cat)); var gr = el('div', 'pl-grid');
        its.forEach(function (t) {
          var b = btn('pl-it', '', function () { UI.agregarPieza(t); H.cerrar(); aviso('Arrastra la pieza para colocarla · tócala para cambiar su valor'); });
          var c = document.createElement('canvas'); b.appendChild(c); b.appendChild(el('span', '', TIPOS[t].nombre)); b.title = TIPOS[t].desc; gr.appendChild(b); cvs.push([c, t]);
        });
        cont.appendChild(gr);
      });
      if (!cont.firstChild) cont.appendChild(el('p', 'sp-desc', 'Sin resultados.'));
      requestAnimationFrame(function () { var C = UI.getC(); cvs.forEach(function (z) { var cv = z[0], bw = Math.max(40, cv.parentElement.clientWidth - 10); cv.style.width = bw + 'px'; cv.style.height = '46px'; DR.miniatura(cv, z[1], C); }); });   /* tamaño explícito: un % dentro de un botón flex se resolvía contra el ancho intrínseco del lienzo */
    }
    bus.addEventListener('input', pintar); pintar();
  };

  /* ---------- ejemplos ---------- */
  BUILD.ejemplos = function (d) {
    var cu = cab(d, 'Circuitos de ejemplo', 'Se abren listos para simular; cambia los valores y observa');
    var L = (root.TLSIMEJ && root.TLSIMEJ.lista) || [];
    L.forEach(function (ej) {
      var b = btn('ls-it', '', function () { confirmarCambio(function () { UI.ejemplo(ej.id); H.cerrar(); }); });
      var t = el('div'); t.appendChild(el('b', '', ej.nombre)); t.appendChild(el('small', '', ej.desc)); b.appendChild(t); var n = el('span', 'n', ej.nivel); n.style.marginLeft = 'auto'; b.appendChild(n); cu.appendChild(b);
    });
    if (!L.length) cu.appendChild(el('p', 'sp-desc', 'No hay ejemplos cargados.'));
  };
  function vacio() { return !E.doc.partes.length; }
  function confirmarCambio(fn) {
    if (vacio() || !E.doc.puedeDeshacer() && E.sinCambios) { fn(); return; }
    var guard = UI.leerGuardados(), act = JSON.stringify(E.doc.serializar());
    var igual = guard.some(function (g) { return JSON.stringify(g.doc) === act; });
    if (igual || E.esEjemplo && !E.doc.puedeDeshacer()) { fn(); return; }
    if (root.confirm('Vas a cambiar de circuito. Si no lo has guardado, se perderá (el último estado queda en «Atrás» solo mientras no cierres el simulador). ¿Continuar?')) fn();
  }
  UI.confirmarCambio = confirmarCambio;

  /* ---------- avisos ---------- */
  BUILD.avisos = function (d) {
    var cu = cab(d, 'Avisos del circuito'), r = E.doc.redes(), n = 0;
    function item(clase, txt, id) {
      var b = el('div', 'av-it ' + clase); b.appendChild(el('div', '', txt));
      if (id) { var bb = btn('', 'Ver pieza', function () { var q = E.doc.parte(id); if (!q) return; UI.seleccionar({ t: 'parte', id: id }); var c = E.doc.caja(q); var W2 = $('simCv').clientWidth, H2 = $('simCv').clientHeight; E.cam.x = W2 / 2 - (c[0] + c[2]) / 2 * E.cam.z; E.cam.y = H2 * 0.3 - (c[1] + c[3]) / 2 * E.cam.z; E.sucio = true; H.abrir('parte'); }); b.appendChild(bb); }
      cu.appendChild(b); n++;
    }
    UI.mot.alertas.forEach(function (a) { item(a.nivel === 'peligro' ? 'p' : '', (a.nivel === 'peligro' ? '🔥 ' : '⚠ ') + a.texto, a.id); });
    r.avisos.forEach(function (a) { item('i', a.texto); });
    UI.mot.avisos.forEach(function (a) { item('', a); });
    if (UI.mot.error) item('p', UI.mot.error);
    var al = r.sinConectar.filter(function (z) { var q = E.doc.parte(z.id); return q && q.t !== 'SONDA' && q.t !== 'GND'; });
    if (al.length) item('', 'Pines sin conectar (cuadros amarillos): ' + al.slice(0, 14).map(function (z) { return z.id + '.' + z.pin; }).join(', ') + (al.length > 14 ? '…' : '') + '. Si es a propósito, ignóralo.');
    if (!n) cu.appendChild(el('p', 'sp-desc', E.doc.partes.length ? 'Todo en orden: ningún componente sobrecargado y el esquema está completo.' : 'Aún no hay piezas.'));
  };

  /* ---------- guardados ---------- */
  function guardarComo(nombre) {
    var L = UI.leerGuardados(), doc = E.doc.serializar(); nombre = (nombre || 'Circuito').slice(0, 40);
    var i; for (i = 0; i < L.length; i++) if (L[i].nombre === nombre) break;
    var o = { id: i < L.length ? L[i].id : Date.now().toString(36), nombre: nombre, fecha: Date.now(), doc: doc, tdiv: UI.osc.tdiv };
    if (i < L.length) L[i] = o; else L.unshift(o); L = L.slice(0, 40);
    if (!UI.escribirGuardados(L)) { aviso('No se pudo guardar: sin espacio en el dispositivo'); return false; }
    E.nombre = nombre; UI.pintarBotones(); UI.guardarAhora(); aviso('Circuito guardado ✔'); return true;
  }
  BUILD.guardados = function (d) {
    d.textContent = '';
    var cu = cab(d, 'Mis circuitos', 'Guardados en este dispositivo y en tu respaldo JSON');
    var fila = el('div', 'sp-ctl'), inp = el('input', 'sp-in'); inp.type = 'text'; inp.maxLength = 40; inp.value = E.nombre === 'Circuito nuevo' ? '' : E.nombre; inp.placeholder = 'Nombre del circuito'; inp.style.textAlign = 'left'; inp.style.fontFamily = 'inherit';
    fila.appendChild(inp); fila.appendChild(btn('sp-st', '💾 Guardar', function () { if (!E.doc.partes.length) { aviso('No hay nada que guardar'); return; } if (guardarComo(inp.value.trim() || 'Circuito')) BUILD.guardados(d); })); fila.lastChild.style.padding = '0 12px'; fila.style.marginBottom = '12px'; cu.appendChild(fila);
    var L = UI.leerGuardados();
    if (!L.length) cu.appendChild(el('p', 'sp-desc', 'Todavía no has guardado ninguno.'));
    L.forEach(function (g, i) {
      var b = btn('ls-it', '', function () { confirmarCambio(function () { UI.cargarDoc(g.doc, g.nombre, { tdiv: g.tdiv }); H.cerrar(); }); });
      var t = el('div'); t.appendChild(el('b', '', g.nombre)); t.appendChild(el('small', '', (g.doc.partes || []).length + ' piezas · ' + new Date(g.fecha).toLocaleDateString())); b.appendChild(t);
      var x = el('span', 'x', '🗑'); x.setAttribute('role', 'button'); x.setAttribute('aria-label', 'Borrar ' + g.nombre);
      x.addEventListener('click', function (ev) { ev.stopPropagation(); if (root.confirm('¿Borrar «' + g.nombre + '»?')) { var A = UI.leerGuardados(); A.splice(i, 1); UI.escribirGuardados(A); BUILD.guardados(d); } });
      b.appendChild(x); cu.appendChild(b);
    });
  };

  /* ---------- archivos ---------- */
  function exportarArchivo() {
    var o = { app: 'inventario-taller-sim', version: 1, nombre: E.nombre, doc: E.doc.serializar(), tdiv: UI.osc.tdiv };
    var blob = new Blob([JSON.stringify(o)], { type: 'application/json' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = (E.nombre.replace(/[^\w\-áéíóúñÁÉÍÓÚÑ ]+/g, '').trim() || 'circuito') + '.circuito.json'; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function importarArchivo() {
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json'; inp.style.display = 'none'; document.body.appendChild(inp);
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0]; inp.remove(); if (!f) return; if (f.size > 3e6) { aviso('Archivo demasiado grande'); return; }
      var rd = new FileReader(); rd.onload = function () {
        try { var o = JSON.parse(rd.result), doc = o && o.doc ? o.doc : o; if (!doc || !Array.isArray(doc.partes)) throw new Error('formato'); confirmarCambio(function () { UI.cargarDoc(doc, (o && o.nombre) || f.name.replace(/\.json$/i, ''), { tdiv: o && o.tdiv }); H.cerrar(); aviso('Circuito importado ✔'); }); }
        catch (e) { aviso('El archivo no es un circuito válido'); }
      };
      rd.readAsText(f);
    });
    inp.click();
  }

  /* ---------- piezas del circuito comparadas con mi stock ---------- */
  BUILD.lista = function (d) {
    d.textContent = '';
    var cu = cab(d, '¿Tengo lo que necesita?', E.nombre);
    var K = root.TLSIMSTOCK, D = root.TLD;
    if (!K || !E.doc.partes.length) { cu.appendChild(el('p', 'sp-desc', 'Pon algunas piezas en el circuito y aquí verás cuáles tienes en tu inventario y cuáles te faltan.')); return; }
    var stock = D && D.piezas ? D.piezas() : [];
    var r = K.comparar(E.doc.partes, stock), c = r.cuenta;
    if (!r.items.length) {
      cu.appendChild(el('p', 'sp-desc', 'Este circuito solo tiene tierra, fuentes o instrumentos: no hay piezas que comprar.'));
    } else {
      var t = [];
      if (c.ok) t.push(c.ok + (c.ok === 1 ? ' lista' : ' listas'));
      if (c.poco) t.push(c.poco + ' con pocas unidades');
      if (c.revisar) t.push(c.revisar + ' por revisar');
      if (c.falta) t.push(c.falta + (c.falta === 1 ? ' falta' : ' faltan'));
      var res = el('p', 'pz-res', (c.ok === r.items.length ? '✅ ¡Tienes todo lo necesario! ' : '') + r.items.length + (r.items.length === 1 ? ' tipo de pieza: ' : ' tipos de pieza: ') + t.join(' · '));
      cu.appendChild(res);
      if (!stock.length) cu.appendChild(el('p', 'sp-desc', 'Todavía no tienes piezas guardadas en Inventario → Piezas, por eso todo aparece como faltante.'));
    }
    var checks = [];
    function etqSt(it) {
      var f = it.filas[0], u = f && f.ubic ? ' (📦 ' + f.ubic + ')' : '', mas = it.filas.length > 1 ? ' y ' + (it.filas.length - 1) + ' más' : '';
      if (it.estado === 'ok') return '✅ Tienes ' + it.tengo + ': ' + f.nombre + u + mas;
      if (it.estado === 'poco') return '⚠️ Tienes ' + it.tengo + ' de ' + it.n + ' → faltan ' + it.falta + (f ? ' · ' + f.nombre + u : '');
      if (it.estado === 'revisar') { var q = it.dudosas[0]; return '❓ Revisa «' + q.nombre + '» (' + q.n + (q.ubic ? ', 📦 ' + q.ubic : '') + '): ' + q.nota; }
      return '❌ No la tienes (faltan ' + it.falta + ')';
    }
    r.items.forEach(function (it) {
      var pide = it.estado !== 'ok', row = el(pide ? 'label' : 'div', 'pz-it ' + it.estado), cb = null;
      if (!pide) row.appendChild(el('span', 'pz-sp'));
      if (pide) { cb = el('input'); cb.type = 'checkbox'; cb.checked = it.estado === 'falta' || it.estado === 'poco'; cb.setAttribute('aria-label', 'Agregar ' + it.etq + ' a me falta'); row.appendChild(cb); checks.push({ cb: cb, it: it }); }
      var tx = el('div', 'pz-tx'); tx.appendChild(el('b', '', it.n + ' × ' + it.etq)); tx.appendChild(el('small', 'pz-st', etqSt(it)));
      if (it.estado !== 'ok' && it.estado !== 'revisar' && it.otras.length) tx.appendChild(el('small', '', 'Tienes de otros valores: ' + it.otras.map(function (o) { return o.nombre + ' (' + o.n + ')'; }).join(', ')));
      if (it.estado === 'poco' && it.dudosas.length) tx.appendChild(el('small', '', 'También podrías revisar «' + it.dudosas[0].nombre + '»: ' + it.dudosas[0].nota));
      if (it.sinProbar) tx.appendChild(el('small', 'pz-av', 'De esas, ' + it.sinProbar + ' sin probar: mídelas antes de armar.'));
      if (it.aviso) tx.appendChild(el('small', 'pz-av', it.aviso));
      row.appendChild(tx); cu.appendChild(row);
    });
    if (r.extras.length) {
      cu.appendChild(el('div', 'pl-cat', 'Además necesitas (no se compra aquí)'));
      r.extras.forEach(function (x) { cu.appendChild(el('p', 'sp-desc', '• ' + x)); });
    }
    if (r.items.length) {
      cu.appendChild(el('p', 'sp-desc', 'La comparación lee nombres, valores y categorías de tu inventario; cuando no puede confirmar una pieza te pide revisarla. Las piezas «Dañadas» no cuentan. Las que ya agregues a «me falta» quedan con cantidad 0 y su mínimo en la cantidad que necesitas.'));
      var pie = el('div', 'pz-pie'), bAdd = btn('hj-btn pri', '', function () {
        var sel = checks.filter(function (x) { return x.cb.checked; }).map(function (x) { return { nombre: x.it.nombre, valor: x.it.valor, categoria: x.it.categoria, falta: x.it.estado === 'ok' ? 0 : Math.max(1, x.it.falta), destino: x.it.destino }; });
        if (!sel.length) { aviso('Marca al menos una pieza'); return; }
        if (!D || !D.pedirPiezas) { aviso('No se pudo conectar con el inventario'); return; }
        var o = D.pedirPiezas(sel, E.nombre);
        if (o.error) { aviso('No se pudo guardar: revisa el espacio del dispositivo'); return; }
        var n = o.nuevas + o.subidas;
        aviso(n ? 'Agregadas ' + n + (n === 1 ? ' pieza' : ' piezas') + ' a «me falta» ✔' : 'No había nada que agregar', n ? 'Ver lista' : '', n ? function () { UI.cerrar(); setTimeout(function () { if (D.verCompras) D.verCompras(); }, 120); } : null);
        BUILD.lista(d);
      });
      function actualizar() { var n = checks.filter(function (x) { return x.cb.checked; }).length; bAdd.textContent = '🛒 A «me falta» (' + n + ')'; bAdd.disabled = !n; }
      checks.forEach(function (x) { x.cb.addEventListener('change', actualizar); });
      if (checks.length) { pie.appendChild(bAdd); actualizar(); }
      pie.appendChild(btn('hj-btn', '📋 Copiar', function () { if (TL.copiar) TL.copiar(K.textoFaltan(r, E.nombre)); }));
      cu.appendChild(pie);
    }
  };

  /* ---------- menú ---------- */
  BUILD.menu = function (d) {
    var cu = cab(d, 'Menú del simulador');
    cu.appendChild(btn('hj-btn pri', '📂  Circuitos de ejemplo', function () { H.abrir('ejemplos'); }));
    cu.appendChild(btn('hj-btn', '🆕  Circuito nuevo (en blanco)', function () { confirmarCambio(function () { UI.nuevo(); H.cerrar(); }); }));
    cu.appendChild(btn('hj-btn', '💾  Guardar / Mis circuitos', function () { H.abrir('guardados'); }));
    cu.appendChild(btn('hj-btn', '🧾  ¿Tengo lo que necesita este circuito?', function () { H.abrir('lista'); }));
    cu.appendChild(btn('hj-btn', '⬇️  Exportar este circuito (archivo)', exportarArchivo));
    cu.appendChild(btn('hj-btn', '⬆️  Importar circuito (archivo)', importarArchivo));
    cu.appendChild(btn('hj-btn', '⤢  Ajustar vista al circuito', function () { UI.ajustar(); H.cerrar(); }));
    cu.appendChild(btn('hj-btn', '❓  Cómo se usa', function () { H.abrir('ayuda'); }));
    cu.appendChild(el('p', 'sp-desc', 'Modelos genéricos aproximados. Para microcontroladores (cargar un .hex) hay una etapa posterior prevista.'));
  };
  BUILD.ayuda = function (d) {
    var cu = cab(d, 'Cómo se usa el simulador'), a = el('div', 'ay');
    a.innerHTML =
      '<p><b>＋ Pieza</b>: elige una pieza; aparece en el centro. <b>Arrástrala</b> para colocarla y <b>tócala</b> para cambiar su valor (siempre dentro de rangos realistas; ◀ ▶ recorre la serie normalizada).</p>' +
      '<p><b>Cables</b>: arrastra desde el <b>círculo de un pin</b> hasta otro pin o punto. Se unen donde terminan, y un cable que acaba sobre otro cable queda unido a él. Con <b>〰 Cable</b> activado puedes empezar en cualquier punto de la cuadrícula.</p>' +
      '<p><b>Tierra</b>: coloca un símbolo <b>GND</b> donde quieras 0 V. Si falta, se toma el negativo de la primera fuente.</p>' +
      '<p><b>▶ Simular</b>: los cables cambian de color con el voltaje (rojo +, azul −), los LED brillan según su corriente y aparece <b>⚠ Avisos</b> si algo se sobrecarga o se funde. Con la simulación en marcha, tocar un interruptor lo abre o lo cierra.</p>' +
      '<p><b>Medir</b>: toca un cable o un pin para ver su voltaje. Pon un <b>voltímetro/amperímetro</b> o una <b>Sonda</b> (se ve en el <b>📈 osciloscopio</b>, hasta 4 canales).</p>' +
      '<p><b>Vista</b>: pellizca para acercar, arrastra el fondo para mover, <b>⤢</b> ajusta a la pantalla.</p>' +
      '<p><b>🧾 ¿Tengo lo que necesita?</b> (menú ☰): compara las piezas del circuito con tu inventario, te dice cuáles tienes, cuáles te faltan y cuáles debes revisar, y puede agregar lo que falta a tu lista de compras.</p>' +
      '<p>Son modelos genéricos y aproximados: sirven para entender un circuito y comparar valores, no sustituyen medir en el banco ni reproducen un componente comercial concreto.</p>';
    cu.appendChild(a); cu.appendChild(btn('hj-btn pri', 'Entendido', function () { H.cerrar(); }));
  };
})(typeof window !== 'undefined' ? window : globalThis);

/* ---- ui_ejemplos ---- */
/* =====================================================================
   SIMULADOR · CIRCUITOS DE EJEMPLO
   partes: [id, tipo, x, y, rotación, parámetros]
   redes:  cadenas de pines 'R1.A' o puntos [x,y] que se unen con cables rectos en L
   extra:  conexiones que ocurren sin cable dibujado (pin sobre un cable, pines que coinciden): solo para verificar
   ===================================================================== */
(function (root) {
  'use strict';
  var SIM = root.TLSIM || (typeof require !== 'undefined' ? require('./sim_core.js') : null);
  var M = root.TLSIMMODEL || (typeof require !== 'undefined' ? require('./ui_model.js') : null);
  var TIPOS = SIM.TIPOS;

  var LISTA = [
    { id: 'led', nombre: 'LED con resistencia', nivel: 'Básico', tdiv: 1e-3,
      desc: 'La forma más simple de encender un LED. Cambia R1 a 47 Ω y mira el aviso de sobrecorriente.',
      hint: 'Prueba R1 = 47 Ω: el LED se quemaría.',
      partes: [['B1', 'BAT', 2, 3, 0, { v: 9 }], ['R1', 'R', 6, 3, 0, { ohm: 470 }], ['D1', 'LED', 12, 3, 1, { color: 'rojo' }], ['G1', 'GND', 2, 8, 0], ['G2', 'GND', 12, 9, 0]],
      redes: [['B1.P', 'R1.A'], ['R1.B', 'D1.A'], ['B1.N', 'G1.GND'], ['D1.K', 'G2.GND']] },
    { id: 'divisor', nombre: 'Divisor de voltaje', nivel: 'Básico', tdiv: 1e-3,
      desc: 'Dos resistencias reparten el voltaje: Vsal = Vent · R2 / (R1 + R2). El voltímetro lo muestra.',
      hint: 'Cambia R2 y compara con la fórmula.',
      partes: [['B1', 'BAT', 2, 3, 0, { v: 12 }], ['R1', 'R', 6, 3, 0, { ohm: 10000 }], ['R2', 'R', 12, 3, 1, { ohm: 4700 }], ['VM1', 'VM', 18, 3, 1], ['G1', 'GND', 2, 8, 0], ['G2', 'GND', 12, 8, 0], ['G3', 'GND', 18, 8, 0]],
      redes: [['B1.P', 'R1.A'], ['R1.B', 'R2.A', 'VM1.A'], ['R2.B', 'G2.GND'], ['VM1.B', 'G3.GND'], ['B1.N', 'G1.GND']] },
    { id: 'mediaonda', nombre: 'Rectificador de media onda con filtro', nivel: 'Intermedio', tdiv: 5e-3,
      desc: 'Un diodo y un capacitor convierten la corriente alterna (60 Hz) en continua con rizado. CH1 = salida, CH2 = entrada.',
      hint: 'Baja C1 a 47 µF y observa cómo crece el rizado en el osciloscopio.',
      partes: [['V1', 'V', 2, 3, 0, { forma: 'seno', amp: 10, f: 60 }], ['D1', 'D', 6, 3, 0, { modelo: 'rectificador' }], ['C1', 'C', 13, 3, 1, { f: 4.7e-4, polar: true, vmax: 25 }], ['R1', 'R', 17, 3, 1, { ohm: 1000 }],
        ['G1', 'GND', 2, 8, 0], ['G2', 'GND', 13, 8, 0], ['G3', 'GND', 17, 8, 0], ['S1', 'SONDA', 15, 3, 0, { canal: 1 }], ['S2', 'SONDA', 4, 3, 0, { canal: 2 }]],
      redes: [['V1.P', 'D1.A'], ['D1.K', 'C1.A', 'R1.A'], ['V1.N', 'G1.GND'], ['C1.B', 'G2.GND'], ['R1.B', 'G3.GND']],
      extra: [['S1.P', 'R1.A'], ['S2.P', 'V1.P']] },
    { id: 'puente', nombre: 'Puente rectificador con filtro', nivel: 'Intermedio', tdiv: 5e-3,
      desc: 'Cuatro diodos aprovechan las dos mitades de la onda: el rizado es la mitad y la frecuencia, el doble.',
      hint: 'Compara el rizado con el ejemplo de media onda.',
      partes: [['V1', 'V', 2, 5, 0, { forma: 'seno', amp: 17, f: 60 }], ['BR1', 'PUENTE', 8, 3, 0], ['C1', 'C', 16, 3, 1, { f: 2.2e-3, polar: true, vmax: 25 }], ['R1', 'R', 20, 3, 1, { ohm: 100, pot: 5 }],
        ['G1', 'GND', 10, 9, 0], ['G2', 'GND', 16, 8, 0], ['G3', 'GND', 20, 8, 0], ['S1', 'SONDA', 13, 3, 0, { canal: 1 }], ['S2', 'SONDA', 4, 5, 0, { canal: 2 }]],
      redes: [['V1.P', 'BR1.AC1'], ['V1.N', [2, 12], [14, 12], [14, 5], 'BR1.AC2'], ['BR1.POS', 'C1.A', 'R1.A'], ['BR1.NEG', 'G1.GND'], ['C1.B', 'G2.GND'], ['R1.B', 'G3.GND']],
      extra: [['S1.P', 'BR1.POS'], ['S2.P', 'V1.P']] },
    { id: 'fuente5v', nombre: 'Fuente de 5 V (puente + 7805)', nivel: 'Avanzado', tdiv: 5e-3,
      desc: 'Adaptador de 12 V alterna → puente → filtro → regulador de 5 V. CH1 = rectificada con rizado, CH2 = salida limpia.',
      hint: 'Sube la carga (R1 = 10 Ω): el regulador se calienta y salta el aviso de disipación.',
      partes: [['V1', 'V', 2, 5, 0, { forma: 'seno', amp: 17, f: 60 }], ['BR1', 'PUENTE', 9, 3, 0], ['C1', 'C', 17, 3, 1, { f: 2.2e-3, polar: true, vmax: 25 }], ['U1', 'REG', 3, 14, 0, { vout: 5 }],
        ['C2', 'C', 12, 15, 1, { f: 1e-4, polar: true, vmax: 16 }], ['R1', 'R', 18, 15, 1, { ohm: 100, pot: 1 }],
        ['G1', 'GND', 11, 8, 0], ['G2', 'GND', 17, 8, 0], ['G3', 'GND', 5, 18, 0], ['G4', 'GND', 12, 20, 0], ['G5', 'GND', 18, 20, 0], ['S1', 'SONDA', 14, 3, 0, { canal: 1 }], ['S2', 'SONDA', 9, 15, 0, { canal: 2 }]],
      redes: [['V1.P', 'BR1.AC1'], ['V1.N', [2, 10], [15, 10], [15, 5], 'BR1.AC2'], ['BR1.POS', 'C1.A', [23, 3], [23, 12], [3, 12], [3, 15]], ['U1.IN', [3, 15]], ['U1.OUT', 'C2.A', 'R1.A'], ['U1.GND', 'G3.GND'], ['BR1.NEG', 'G1.GND'], ['C1.B', 'G2.GND'], ['C2.B', 'G4.GND'], ['R1.B', 'G5.GND']],
      extra: [['S1.P', 'BR1.POS'], ['S2.P', 'U1.OUT'], ['U1.IN', 'BR1.POS']] },
    { id: 'zener', nombre: 'Regulador con diodo Zener', nivel: 'Básico', tdiv: 1e-3,
      desc: 'El Zener mantiene ≈ 5,1 V aunque cambie la carga. Cambia R2 o el voltaje de la batería.',
      hint: 'Baja R2 a 100 Ω: el Zener ya no alcanza y el voltaje cae.',
      partes: [['B1', 'BAT', 2, 3, 0, { v: 12 }], ['R1', 'R', 5, 3, 0, { ohm: 330, pot: 1 }], ['Z1', 'DZ', 10, 7, 3, { vz: 5.1 }], ['R2', 'R', 14, 3, 1, { ohm: 1000 }], ['VM1', 'VM', 18, 3, 1],
        ['G1', 'GND', 2, 8, 0], ['G2', 'GND', 10, 8, 0], ['G3', 'GND', 14, 8, 0], ['G4', 'GND', 18, 8, 0]],
      redes: [['B1.P', 'R1.A'], ['R1.B', 'Z1.K', 'R2.A', 'VM1.A'], ['Z1.A', 'G2.GND'], ['R2.B', 'G3.GND'], ['VM1.B', 'G4.GND'], ['B1.N', 'G1.GND']] },
    { id: 'bjt', nombre: 'Transistor como interruptor', nivel: 'Básico', tdiv: 1e-3,
      desc: 'Una corriente pequeña de base (RB) controla la corriente del LED. El voltímetro mide Vce: casi 0 V cuando está saturado.',
      hint: 'Con la simulación en marcha, toca el interruptor. Prueba RB = 1 MΩ: el transistor sale de saturación.',
      partes: [['B1', 'BAT', 2, 3, 0, { v: 9 }], ['SW1', 'SW', 6, 5, 1, { cerrado: true }], ['R2', 'R', 8, 3, 0, { ohm: 470 }], ['D1', 'LED', 14, 3, 1, { color: 'verde' }], ['RB', 'R', 8, 10, 0, { ohm: 10000 }],
        ['Q1', 'Q', 12, 8, 0, { tipo: 'NPN', bf: 100 }], ['VM1', 'VM', 19, 8, 1], ['G1', 'GND', 2, 8, 0], ['G2', 'GND', 14, 13, 0], ['G3', 'GND', 19, 13, 0]],
      redes: [['B1.P', 'R2.A'], ['SW1.A', [6, 3]], ['R2.B', 'D1.A'], ['D1.K', 'Q1.C'], ['VM1.A', 'Q1.C'], ['SW1.B', [6, 10], 'RB.A'], ['Q1.E', 'G2.GND'], ['VM1.B', 'G3.GND'], ['B1.N', 'G1.GND']],
      extra: [['SW1.A', 'B1.P'], ['RB.B', 'Q1.B']] },
    { id: 'mosfet', nombre: 'MOSFET controlando una carga', nivel: 'Intermedio', tdiv: 1e-3,
      desc: 'El potenciómetro fija el voltaje de puerta. Por debajo de Vth ≈ 3 V el MOSFET no conduce; por encima, la carga se alimenta.',
      hint: 'Mueve el cursor del potenciómetro (RV1) y mira el voltímetro de la carga.',
      partes: [['B1', 'BAT', 2, 2, 0, { v: 12 }], ['RV1', 'POT', 7, 12, 3, { ohm: 10000, pos: 0.27 }], ['VM1', 'VM', 11, 2, 1], ['M1', 'M', 15, 6, 0, { tipo: 'N', vth: 3, kp: 2 }], ['RL', 'R', 17, 2, 1, { ohm: 47, pot: 5 }],
        ['G1', 'GND', 2, 7, 0], ['G2', 'GND', 7, 13, 0], ['G3', 'GND', 17, 11, 0]],
      redes: [['B1.P', 'VM1.A', 'RL.A'], ['RV1.B', [7, 2]], ['RV1.W', [9, 8], 'M1.G'], ['RV1.A', 'G2.GND'], ['VM1.B', 'RL.B'], ['M1.S', 'G3.GND'], ['B1.N', 'G1.GND']],
      extra: [['RV1.B', 'B1.P'], ['RL.B', 'M1.D']] },
    { id: 'opamp', nombre: 'Amplificador no inversor (op-amp)', nivel: 'Intermedio', tdiv: 2e-4,
      desc: 'Ganancia = 1 + Rf/R1 = 3. Con una sola fuente de 12 V, la señal de entrada lleva un nivel de 2,5 V. CH1 = salida, CH2 = entrada.',
      hint: 'Cambia Rf a 100 kΩ (ganancia 11) y verás la señal recortada por la alimentación.',
      partes: [['V1', 'V', 2, 9, 0, { forma: 'seno', amp: 0.5, offset: 2.5, f: 1000 }], ['OA1', 'OA', 10, 6, 0], ['R1', 'R', 8, 4, 2, { ohm: 10000 }], ['RF', 'R', 8, 0, 0, { ohm: 20000 }], ['B2', 'BAT', 13, 5, 2, { v: 12 }],
        ['G1', 'GND', 2, 14, 0], ['G2', 'GND', 11, 3, 0], ['G3', 'GND', 13, 11, 0], ['G4', 'GND', 4, 6, 0], ['S1', 'SONDA', 18, 4, 0, { canal: 1 }], ['S2', 'SONDA', 5, 9, 0, { canal: 2 }]],
      redes: [['V1.P', 'OA1.INP'], ['OA1.INN', [8, 7], [8, 0], 'RF.A'], ['R1.B', 'G4.GND'], ['RF.B', [18, 0], [18, 8], 'OA1.OUT'], ['B2.P', 'OA1.VP'], ['B2.N', [11, 1], 'G2.GND'], ['OA1.VN', 'G3.GND'], ['V1.N', 'G1.GND']],
      extra: [['S1.P', 'OA1.OUT'], ['S2.P', 'V1.P'], ['R1.A', 'OA1.INN']] },
    { id: 'ne555', nombre: 'Oscilador 555 (LED intermitente)', nivel: 'Intermedio', tdiv: 0.1,
      desc: 'El 555 en modo astable hace parpadear un LED a ≈ 1 Hz: f = 1,44 / ((R1 + 2·R2)·C1). CH1 = salida, CH2 = voltaje del capacitor.',
      hint: 'Cambia R2 o C1 y compara la frecuencia con la fórmula.',
      partes: [['B1', 'BAT', 1, 3, 0, { v: 9 }], ['R1', 'R', 6, 1, 1, { ohm: 1000 }], ['R2', 'R', 6, 5, 1, { ohm: 68000 }], ['C1', 'C', 6, 9, 1, { f: 1e-5, polar: true, vmax: 16 }], ['U1', 'NE555', 11, 2, 0, { tipo: 'NE555' }],
        ['R3', 'R', 21, 5, 1, { ohm: 330 }], ['D1', 'LED', 21, 9, 1, { color: 'rojo' }], ['C2', 'C', 19, 14, 2, { f: 1e-8 }],
        ['G1', 'GND', 1, 8, 0], ['G2', 'GND', 17, 10, 0], ['G3', 'GND', 6, 14, 0], ['G4', 'GND', 21, 14, 0], ['G5', 'GND', 15, 15, 0], ['S1', 'SONDA', 19, 5, 0, { canal: 1 }], ['S2', 'SONDA', 3, 9, 0, { canal: 2 }]],
      redes: [['B1.P', [1, 0], [6, 0], 'R1.A'], [[6, 0], [19, 0]], ['U1.RST', [10, 3], [10, 0]], ['U1.VCC', [19, 3], [19, 0]], ['U1.DIS', 'R1.B'], ['U1.TRIG', 'C1.A'], ['U1.THR', [10, 7], [10, 9]], ['C1.A', [3, 9]],
        ['U1.OUT', 'R3.A'], ['U1.CTRL', [19, 7], [19, 14], 'C2.A'], ['C2.B', 'G5.GND'], ['U1.GND', 'G2.GND'], ['C1.B', 'G3.GND'], ['D1.K', 'G4.GND'], ['B1.N', 'G1.GND']],
      extra: [['S1.P', 'U1.OUT'], ['S2.P', 'C1.A'], ['R1.B', 'R2.A'], ['R2.B', 'C1.A'], ['R1.A', 'B1.P'], ['U1.RST', 'B1.P'], ['U1.VCC', 'B1.P'], ['U1.THR', 'U1.TRIG'], ['R3.B', 'D1.A'], ['C2.A', 'U1.CTRL']] },
    { id: 'rele', nombre: 'Relé accionado con transistor', nivel: 'Avanzado', tdiv: 1e-3,
      desc: 'Un transistor activa la bobina del relé; el diodo D1 absorbe el pico al soltarla. Los contactos encienden el LED verde (NO) o el rojo (NC).',
      hint: 'Con la simulación en marcha, toca el interruptor. Quita D1 y mira cómo sube el voltaje del colector al soltar.',
      partes: [['B1', 'BAT', 1, 3, 0, { v: 12 }], ['K1', 'RLY', 12, 3, 0, { rbob: 400, vpick: 9, vdrop: 1.2 }], ['D1', 'D', 7, 7, 3, { modelo: 'rectificador' }], ['SW1', 'SW', -2, 13, 0, { cerrado: false }], ['RB', 'R', 2, 13, 0, { ohm: 4700 }],
        ['Q1', 'Q', 6, 11, 0, { tipo: 'NPN', bf: 100 }], ['R3', 'R', 20, 3, 1, { ohm: 680 }], ['D2', 'LED', 20, 7, 1, { color: 'verde' }], ['R4', 'R', 18, 13, 1, { ohm: 680 }], ['D3', 'LED', 18, 17, 1, { color: 'rojo' }],
        ['G1', 'GND', 1, 8, 0], ['G2', 'GND', 8, 16, 0], ['G3', 'GND', 20, 12, 0], ['G4', 'GND', 18, 22, 0]],
      redes: [['B1.P', [1, 0], [19, 0]], [[1, 0], [-2, 0], 'SW1.A'], ['K1.B1', [7, 3], [7, 0]], ['D1.A', 'K1.B2'], ['K1.B2', [12, 11], 'Q1.C'], ['Q1.E', 'G2.GND'], ['K1.COM', [19, 5], [19, 0]], ['K1.NO', 'R3.A'], ['D2.K', 'G3.GND'], ['K1.NC', 'R4.A'], ['D3.K', 'G4.GND'], ['B1.N', 'G1.GND']],
      extra: [['SW1.A', 'B1.P'], ['D1.K', 'K1.B1', 'B1.P'], ['K1.COM', 'B1.P'], ['SW1.B', 'RB.A'], ['RB.B', 'Q1.B'], ['R3.B', 'D2.A'], ['R4.B', 'D3.A']] },
    { id: 'filtrorc', nombre: 'Filtro RC (paso bajo)', nivel: 'Básico', tdiv: 1e-3,
      desc: 'La señal cuadrada carga y descarga el capacitor con τ = R·C = 1 ms. CH1 = entrada, CH2 = salida.',
      hint: 'Cambia C1 a 1 µF (τ = 10 ms) y la salida se vuelve casi una línea con rizado triangular.',
      partes: [['V1', 'V', 2, 3, 0, { forma: 'cuadrada', amp: 2.5, offset: 2.5, f: 200 }], ['R1', 'R', 6, 3, 0, { ohm: 10000 }], ['C1', 'C', 12, 3, 1, { f: 1e-7 }], ['G1', 'GND', 2, 8, 0], ['G2', 'GND', 12, 8, 0],
        ['S1', 'SONDA', 4, 3, 0, { canal: 1 }], ['S2', 'SONDA', 11, 3, 0, { canal: 2 }]],
      redes: [['V1.P', 'R1.A'], ['R1.B', 'C1.A'], ['V1.N', 'G1.GND'], ['C1.B', 'G2.GND']],
      extra: [['S1.P', 'V1.P'], ['S2.P', 'R1.B']] },
    { id: 'fusible', nombre: 'Fusible que protege un circuito', nivel: 'Básico', tdiv: 1e-2,
      desc: 'Un cortocircuito casi total (3 Ω a 12 V = 4 A) funde el fusible de 1 A en milisegundos y la corriente cae a cero.',
      hint: 'Pulsa «⟲ Reiniciar» para reponer el fusible. Prueba R1 = 12 Ω (1 A): no se funde.',
      partes: [['B1', 'BAT', 2, 3, 0, { v: 12, rint: 0.05 }], ['F1', 'FUS', 6, 3, 0, { imax: 1 }], ['AM1', 'AM', 12, 3, 0], ['R1', 'R', 18, 3, 1, { ohm: 3, pot: 100 }], ['G1', 'GND', 2, 8, 0], ['G2', 'GND', 18, 8, 0]],
      redes: [['B1.P', 'F1.A'], ['F1.B', 'AM1.A'], ['AM1.B', 'R1.A'], ['B1.N', 'G1.GND'], ['R1.B', 'G2.GND']] },
    { id: 'trafo', nombre: 'Transformador reductor 110 V → 12 V', nivel: 'Intermedio', tdiv: 5e-3,
      desc: 'Relación 9:1 con la red de 110 V / 60 Hz: el secundario entrega ≈ 12 V eficaces (17 V de pico). CH1 = primario, CH2 = secundario.',
      hint: 'Cambia la relación Np/Ns de TR1 y mira el voltaje del secundario.',
      partes: [['V1', 'V', 2, 3, 0, { forma: 'seno', amp: 155, f: 60 }], ['TR1', 'TR', 8, 3, 0, { relacion: 9, lp: 5 }], ['R1', 'R', 15, 3, 1, { ohm: 100, pot: 25 }], ['G1', 'GND', 5, 7, 0], ['G2', 'GND', 14, 7, 0],
        ['S1', 'SONDA', 4, 3, 0, { canal: 1 }], ['S2', 'SONDA', 14, 3, 0, { canal: 2 }]],
      redes: [['V1.P', 'TR1.P1'], ['V1.N', 'TR1.P2'], ['TR1.S1', 'R1.A'], ['TR1.S2', 'R1.B']],
      extra: [['G1.GND', 'V1.N'], ['G2.GND', 'R1.B'], ['S1.P', 'V1.P'], ['S2.P', 'TR1.S1']] }
  ];

  function pos(doc, ref) {
    if (Array.isArray(ref)) return ref;
    var m = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)$/.exec(ref), q = doc.parte(m[1]);
    if (!q) throw new Error('Pieza inexistente: ' + m[1]);
    var k = TIPOS[q.t].pines.indexOf(m[2]);
    if (k < 0) throw new Error('Pin inexistente: ' + ref);
    return doc.pines(q)[k];
  }
  /* ov: valores que reemplazan los del ejemplo, p. ej. { R1: { ohm: 330 }, B1: { v: 9 } } (desde las calculadoras).
     Se respetan los rangos realistas de cada pieza; lo que se tuvo que recortar queda en d.ajustes. */
  function construir(ej, ov) {
    var d = new M.Doc(); d.ajustes = [];
    ej.partes.forEach(function (p) {
      var pr = p[5] || null, o = ov && ov[p[0]];
      if (o) pr = Object.assign({}, pr || {}, o);
      var q = d.agregar(p[1], p[2], p[3], p[4] || 0, pr, p[0]); if (!q || q.id !== p[0]) throw new Error('No se pudo agregar ' + p[0]);
      if (o) Object.keys(o).forEach(function (k) {
        var def = TIPOS[p[1]].p[k], pedido = o[k], real = q.p[k];
        if (!def || typeof pedido !== 'number' || typeof real !== 'number' || !isFinite(pedido)) return;
        if (Math.abs(real - pedido) > 1e-9 * Math.max(1e-12, Math.abs(pedido))) d.ajustes.push(p[0] + ' · ' + def.etq + ': ' + SIM.fmt(pedido, def.u) + ' → ' + SIM.fmt(real, def.u));
      });
    });
    ej.redes.forEach(function (red) {
      for (var k = 1; k < red.length; k++) { var a = pos(d, red[k - 1]), b = pos(d, red[k]); if (a[0] !== b[0] || a[1] !== b[1]) d.agregarCable(a[0], a[1], b[0], b[1], true); }
    });
    d.pila = []; d.rehacerPila = [];
    return d;
  }
  function porId(id) { for (var i = 0; i < LISTA.length; i++) if (LISTA[i].id === id) return LISTA[i]; return null; }
  var API = { lista: LISTA, construir: construir, porId: porId, pos: pos };
  root.TLSIMEJ = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;

  /* carga de un ejemplo en el editor */
  if (root.TLSIMUI) {
    var UI = root.TLSIMUI, E = UI.E;
    /* opc (opcional, desde las calculadoras): { ov: valores nuevos por pieza, nombre, hint, tdiv (segundos por división; se ajusta al más cercano) } */
    UI.ejemplo = function (id, silencioso, opc) {
      var ej = porId(id); if (!ej) return;
      opc = opc || {};
      var d = construir(ej, opc.ov), td = ej.tdiv;
      if (opc.tdiv && isFinite(opc.tdiv) && opc.tdiv > 0 && UI.TDIV) {
        var best = UI.TDIV[0], k; for (k = 0; k < UI.TDIV.length; k++) if (Math.abs(Math.log(UI.TDIV[k] / opc.tdiv)) < Math.abs(Math.log(best / opc.tdiv))) best = UI.TDIV[k];
        td = best;
      }
      UI.cargarDoc(d.serializar(), String(opc.nombre || ej.nombre).slice(0, 40), { tdiv: td });
      E.esEjemplo = true; UI.setCorriendo(!silencioso); if (UI.mostrarOsc) UI.mostrarOsc(ej.partes.some(function (p) { return p[1] === 'SONDA'; }));
      if (!silencioso && root.TL && root.TL.aviso) {
        if (d.ajustes.length) root.TL.aviso('El simulador tiene límites realistas y ajusté: ' + d.ajustes.slice(0, 2).join('; ') + (d.ajustes.length > 2 ? '…' : ''));
        else if (opc.hint || ej.hint) root.TL.aviso(opc.hint || ej.hint);
      }
      return d.ajustes;
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);

