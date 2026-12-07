// assets/external/fflate-0.8.2/browser.js
var u8 = Uint8Array;
var u16 = Uint16Array;
var i32 = Int32Array;
var fleb = new u8([
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  2,
  2,
  2,
  2,
  3,
  3,
  3,
  3,
  4,
  4,
  4,
  4,
  5,
  5,
  5,
  5,
  0,
  /* unused */
  0,
  0,
  /* impossible */
  0
]);
var fdeb = new u8([
  0,
  0,
  0,
  0,
  1,
  1,
  2,
  2,
  3,
  3,
  4,
  4,
  5,
  5,
  6,
  6,
  7,
  7,
  8,
  8,
  9,
  9,
  10,
  10,
  11,
  11,
  12,
  12,
  13,
  13,
  /* unused */
  0,
  0
]);
var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
var freb = function(eb, start) {
  var b = new u16(31);
  for (var i2 = 0; i2 < 31; ++i2) {
    b[i2] = start += 1 << eb[i2 - 1];
  }
  var r = new i32(b[30]);
  for (var i2 = 1; i2 < 30; ++i2) {
    for (var j = b[i2]; j < b[i2 + 1]; ++j) {
      r[j] = j - b[i2] << 5 | i2;
    }
  }
  return { b, r };
};
var _a = freb(fleb, 2);
var fl = _a.b;
var revfl = _a.r;
fl[28] = 258, revfl[258] = 28;
var _b = freb(fdeb, 0);
var fd = _b.b;
var revfd = _b.r;
var rev = new u16(32768);
for (i = 0; i < 32768; ++i) {
  x = (i & 43690) >> 1 | (i & 21845) << 1;
  x = (x & 52428) >> 2 | (x & 13107) << 2;
  x = (x & 61680) >> 4 | (x & 3855) << 4;
  rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
}
var x;
var i;
var hMap = (function(cd, mb, r) {
  var s = cd.length;
  var i2 = 0;
  var l = new u16(mb);
  for (; i2 < s; ++i2) {
    if (cd[i2])
      ++l[cd[i2] - 1];
  }
  var le = new u16(mb);
  for (i2 = 1; i2 < mb; ++i2) {
    le[i2] = le[i2 - 1] + l[i2 - 1] << 1;
  }
  var co;
  if (r) {
    co = new u16(1 << mb);
    var rvb = 15 - mb;
    for (i2 = 0; i2 < s; ++i2) {
      if (cd[i2]) {
        var sv = i2 << 4 | cd[i2];
        var r_1 = mb - cd[i2];
        var v = le[cd[i2] - 1]++ << r_1;
        for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
          co[rev[v] >> rvb] = sv;
        }
      }
    }
  } else {
    co = new u16(s);
    for (i2 = 0; i2 < s; ++i2) {
      if (cd[i2]) {
        co[i2] = rev[le[cd[i2] - 1]++] >> 15 - cd[i2];
      }
    }
  }
  return co;
});
var flt = new u8(288);
for (i = 0; i < 144; ++i)
  flt[i] = 8;
var i;
for (i = 144; i < 256; ++i)
  flt[i] = 9;
var i;
for (i = 256; i < 280; ++i)
  flt[i] = 7;
var i;
for (i = 280; i < 288; ++i)
  flt[i] = 8;
var i;
var fdt = new u8(32);
for (i = 0; i < 32; ++i)
  fdt[i] = 5;
var i;
var flm = /* @__PURE__ */ hMap(flt, 9, 0);
var fdm = /* @__PURE__ */ hMap(fdt, 5, 0);
var shft = function(p) {
  return (p + 7) / 8 | 0;
};
var slc = function(v, s, e) {
  if (s == null || s < 0)
    s = 0;
  if (e == null || e > v.length)
    e = v.length;
  return new u8(v.subarray(s, e));
};
var wbits = function(d, p, v) {
  v <<= p & 7;
  var o = p / 8 | 0;
  d[o] |= v;
  d[o + 1] |= v >> 8;
};
var wbits16 = function(d, p, v) {
  v <<= p & 7;
  var o = p / 8 | 0;
  d[o] |= v;
  d[o + 1] |= v >> 8;
  d[o + 2] |= v >> 16;
};
var hTree = function(d, mb) {
  var t = [];
  for (var i2 = 0; i2 < d.length; ++i2) {
    if (d[i2])
      t.push({ s: i2, f: d[i2] });
  }
  var s = t.length;
  var t2 = t.slice();
  if (!s)
    return { t: et, l: 0 };
  if (s == 1) {
    var v = new u8(t[0].s + 1);
    v[t[0].s] = 1;
    return { t: v, l: 1 };
  }
  t.sort(function(a, b) {
    return a.f - b.f;
  });
  t.push({ s: -1, f: 25001 });
  var l = t[0], r = t[1], i0 = 0, i1 = 1, i22 = 2;
  t[0] = { s: -1, f: l.f + r.f, l, r };
  while (i1 != s - 1) {
    l = t[t[i0].f < t[i22].f ? i0++ : i22++];
    r = t[i0 != i1 && t[i0].f < t[i22].f ? i0++ : i22++];
    t[i1++] = { s: -1, f: l.f + r.f, l, r };
  }
  var maxSym = t2[0].s;
  for (var i2 = 1; i2 < s; ++i2) {
    if (t2[i2].s > maxSym)
      maxSym = t2[i2].s;
  }
  var tr = new u16(maxSym + 1);
  var mbt = ln(t[i1 - 1], tr, 0);
  if (mbt > mb) {
    var i2 = 0, dt = 0;
    var lft = mbt - mb, cst = 1 << lft;
    t2.sort(function(a, b) {
      return tr[b.s] - tr[a.s] || a.f - b.f;
    });
    for (; i2 < s; ++i2) {
      var i2_1 = t2[i2].s;
      if (tr[i2_1] > mb) {
        dt += cst - (1 << mbt - tr[i2_1]);
        tr[i2_1] = mb;
      } else
        break;
    }
    dt >>= lft;
    while (dt > 0) {
      var i2_2 = t2[i2].s;
      if (tr[i2_2] < mb)
        dt -= 1 << mb - tr[i2_2]++ - 1;
      else
        ++i2;
    }
    for (; i2 >= 0 && dt; --i2) {
      var i2_3 = t2[i2].s;
      if (tr[i2_3] == mb) {
        --tr[i2_3];
        ++dt;
      }
    }
    mbt = mb;
  }
  return { t: new u8(tr), l: mbt };
};
var ln = function(n, l, d) {
  return n.s == -1 ? Math.max(ln(n.l, l, d + 1), ln(n.r, l, d + 1)) : l[n.s] = d;
};
var lc = function(c) {
  var s = c.length;
  while (s && !c[--s])
    ;
  var cl = new u16(++s);
  var cli = 0, cln = c[0], cls = 1;
  var w = function(v) {
    cl[cli++] = v;
  };
  for (var i2 = 1; i2 <= s; ++i2) {
    if (c[i2] == cln && i2 != s)
      ++cls;
    else {
      if (!cln && cls > 2) {
        for (; cls > 138; cls -= 138)
          w(32754);
        if (cls > 2) {
          w(cls > 10 ? cls - 11 << 5 | 28690 : cls - 3 << 5 | 12305);
          cls = 0;
        }
      } else if (cls > 3) {
        w(cln), --cls;
        for (; cls > 6; cls -= 6)
          w(8304);
        if (cls > 2)
          w(cls - 3 << 5 | 8208), cls = 0;
      }
      while (cls--)
        w(cln);
      cls = 1;
      cln = c[i2];
    }
  }
  return { c: cl.subarray(0, cli), n: s };
};
var clen = function(cf, cl) {
  var l = 0;
  for (var i2 = 0; i2 < cl.length; ++i2)
    l += cf[i2] * cl[i2];
  return l;
};
var wfblk = function(out, pos, dat) {
  var s = dat.length;
  var o = shft(pos + 2);
  out[o] = s & 255;
  out[o + 1] = s >> 8;
  out[o + 2] = out[o] ^ 255;
  out[o + 3] = out[o + 1] ^ 255;
  for (var i2 = 0; i2 < s; ++i2)
    out[o + i2 + 4] = dat[i2];
  return (o + 4 + s) * 8;
};
var wblk = function(dat, out, final, syms, lf, df, eb, li, bs, bl, p) {
  wbits(out, p++, final);
  ++lf[256];
  var _a2 = hTree(lf, 15), dlt = _a2.t, mlb = _a2.l;
  var _b2 = hTree(df, 15), ddt = _b2.t, mdb = _b2.l;
  var _c = lc(dlt), lclt = _c.c, nlc = _c.n;
  var _d = lc(ddt), lcdt = _d.c, ndc = _d.n;
  var lcfreq = new u16(19);
  for (var i2 = 0; i2 < lclt.length; ++i2)
    ++lcfreq[lclt[i2] & 31];
  for (var i2 = 0; i2 < lcdt.length; ++i2)
    ++lcfreq[lcdt[i2] & 31];
  var _e = hTree(lcfreq, 7), lct = _e.t, mlcb = _e.l;
  var nlcc = 19;
  for (; nlcc > 4 && !lct[clim[nlcc - 1]]; --nlcc)
    ;
  var flen = bl + 5 << 3;
  var ftlen = clen(lf, flt) + clen(df, fdt) + eb;
  var dtlen = clen(lf, dlt) + clen(df, ddt) + eb + 14 + 3 * nlcc + clen(lcfreq, lct) + 2 * lcfreq[16] + 3 * lcfreq[17] + 7 * lcfreq[18];
  if (bs >= 0 && flen <= ftlen && flen <= dtlen)
    return wfblk(out, p, dat.subarray(bs, bs + bl));
  var lm, ll, dm, dl;
  wbits(out, p, 1 + (dtlen < ftlen)), p += 2;
  if (dtlen < ftlen) {
    lm = hMap(dlt, mlb, 0), ll = dlt, dm = hMap(ddt, mdb, 0), dl = ddt;
    var llm = hMap(lct, mlcb, 0);
    wbits(out, p, nlc - 257);
    wbits(out, p + 5, ndc - 1);
    wbits(out, p + 10, nlcc - 4);
    p += 14;
    for (var i2 = 0; i2 < nlcc; ++i2)
      wbits(out, p + 3 * i2, lct[clim[i2]]);
    p += 3 * nlcc;
    var lcts = [lclt, lcdt];
    for (var it = 0; it < 2; ++it) {
      var clct = lcts[it];
      for (var i2 = 0; i2 < clct.length; ++i2) {
        var len = clct[i2] & 31;
        wbits(out, p, llm[len]), p += lct[len];
        if (len > 15)
          wbits(out, p, clct[i2] >> 5 & 127), p += clct[i2] >> 12;
      }
    }
  } else {
    lm = flm, ll = flt, dm = fdm, dl = fdt;
  }
  for (var i2 = 0; i2 < li; ++i2) {
    var sym = syms[i2];
    if (sym > 255) {
      var len = sym >> 18 & 31;
      wbits16(out, p, lm[len + 257]), p += ll[len + 257];
      if (len > 7)
        wbits(out, p, sym >> 23 & 31), p += fleb[len];
      var dst = sym & 31;
      wbits16(out, p, dm[dst]), p += dl[dst];
      if (dst > 3)
        wbits16(out, p, sym >> 5 & 8191), p += fdeb[dst];
    } else {
      wbits16(out, p, lm[sym]), p += ll[sym];
    }
  }
  wbits16(out, p, lm[256]);
  return p + ll[256];
};
var deo = /* @__PURE__ */ new i32([65540, 131080, 131088, 131104, 262176, 1048704, 1048832, 2114560, 2117632]);
var et = /* @__PURE__ */ new u8(0);
var dflt = function(dat, lvl, plvl, pre, post, st) {
  var s = st.z || dat.length;
  var o = new u8(pre + s + 5 * (1 + Math.ceil(s / 7e3)) + post);
  var w = o.subarray(pre, o.length - post);
  var lst = st.l;
  var pos = (st.r || 0) & 7;
  if (lvl) {
    if (pos)
      w[0] = st.r >> 3;
    var opt = deo[lvl - 1];
    var n = opt >> 13, c = opt & 8191;
    var msk_1 = (1 << plvl) - 1;
    var prev = st.p || new u16(32768), head = st.h || new u16(msk_1 + 1);
    var bs1_1 = Math.ceil(plvl / 3), bs2_1 = 2 * bs1_1;
    var hsh = function(i3) {
      return (dat[i3] ^ dat[i3 + 1] << bs1_1 ^ dat[i3 + 2] << bs2_1) & msk_1;
    };
    var syms = new i32(25e3);
    var lf = new u16(288), df = new u16(32);
    var lc_1 = 0, eb = 0, i2 = st.i || 0, li = 0, wi = st.w || 0, bs = 0;
    for (; i2 + 2 < s; ++i2) {
      var hv = hsh(i2);
      var imod = i2 & 32767, pimod = head[hv];
      prev[imod] = pimod;
      head[hv] = imod;
      if (wi <= i2) {
        var rem = s - i2;
        if ((lc_1 > 7e3 || li > 24576) && (rem > 423 || !lst)) {
          pos = wblk(dat, w, 0, syms, lf, df, eb, li, bs, i2 - bs, pos);
          li = lc_1 = eb = 0, bs = i2;
          for (var j = 0; j < 286; ++j)
            lf[j] = 0;
          for (var j = 0; j < 30; ++j)
            df[j] = 0;
        }
        var l = 2, d = 0, ch_1 = c, dif = imod - pimod & 32767;
        if (rem > 2 && hv == hsh(i2 - dif)) {
          var maxn = Math.min(n, rem) - 1;
          var maxd = Math.min(32767, i2);
          var ml = Math.min(258, rem);
          while (dif <= maxd && --ch_1 && imod != pimod) {
            if (dat[i2 + l] == dat[i2 + l - dif]) {
              var nl = 0;
              for (; nl < ml && dat[i2 + nl] == dat[i2 + nl - dif]; ++nl)
                ;
              if (nl > l) {
                l = nl, d = dif;
                if (nl > maxn)
                  break;
                var mmd = Math.min(dif, nl - 2);
                var md = 0;
                for (var j = 0; j < mmd; ++j) {
                  var ti = i2 - dif + j & 32767;
                  var pti = prev[ti];
                  var cd = ti - pti & 32767;
                  if (cd > md)
                    md = cd, pimod = ti;
                }
              }
            }
            imod = pimod, pimod = prev[imod];
            dif += imod - pimod & 32767;
          }
        }
        if (d) {
          syms[li++] = 268435456 | revfl[l] << 18 | revfd[d];
          var lin = revfl[l] & 31, din = revfd[d] & 31;
          eb += fleb[lin] + fdeb[din];
          ++lf[257 + lin];
          ++df[din];
          wi = i2 + l;
          ++lc_1;
        } else {
          syms[li++] = dat[i2];
          ++lf[dat[i2]];
        }
      }
    }
    for (i2 = Math.max(i2, wi); i2 < s; ++i2) {
      syms[li++] = dat[i2];
      ++lf[dat[i2]];
    }
    pos = wblk(dat, w, lst, syms, lf, df, eb, li, bs, i2 - bs, pos);
    if (!lst) {
      st.r = pos & 7 | w[pos / 8 | 0] << 3;
      pos -= 7;
      st.h = head, st.p = prev, st.i = i2, st.w = wi;
    }
  } else {
    for (var i2 = st.w || 0; i2 < s + lst; i2 += 65535) {
      var e = i2 + 65535;
      if (e >= s) {
        w[pos / 8 | 0] = lst;
        e = s;
      }
      pos = wfblk(w, pos + 1, dat.subarray(i2, e));
    }
    st.i = s;
  }
  return slc(o, 0, pre + shft(pos) + post);
};
var crct = /* @__PURE__ */ (function() {
  var t = new Int32Array(256);
  for (var i2 = 0; i2 < 256; ++i2) {
    var c = i2, k = 9;
    while (--k)
      c = (c & 1 && -306674912) ^ c >>> 1;
    t[i2] = c;
  }
  return t;
})();
var crc = function() {
  var c = -1;
  return {
    p: function(d) {
      var cr = c;
      for (var i2 = 0; i2 < d.length; ++i2)
        cr = crct[cr & 255 ^ d[i2]] ^ cr >>> 8;
      c = cr;
    },
    d: function() {
      return ~c;
    }
  };
};
var adler = function() {
  var a = 1, b = 0;
  return {
    p: function(d) {
      var n = a, m = b;
      var l = d.length | 0;
      for (var i2 = 0; i2 != l; ) {
        var e = Math.min(i2 + 2655, l);
        for (; i2 < e; ++i2)
          m += n += d[i2];
        n = (n & 65535) + 15 * (n >> 16), m = (m & 65535) + 15 * (m >> 16);
      }
      a = n, b = m;
    },
    d: function() {
      a %= 65521, b %= 65521;
      return (a & 255) << 24 | (a & 65280) << 8 | (b & 255) << 8 | b >> 8;
    }
  };
};
var dopt = function(dat, opt, pre, post, st) {
  if (!st) {
    st = { l: 1 };
    if (opt.dictionary) {
      var dict = opt.dictionary.subarray(-32768);
      var newDat = new u8(dict.length + dat.length);
      newDat.set(dict);
      newDat.set(dat, dict.length);
      dat = newDat;
      st.w = dict.length;
    }
  }
  return dflt(dat, opt.level == null ? 6 : opt.level, opt.mem == null ? st.l ? Math.ceil(Math.max(8, Math.min(13, Math.log(dat.length))) * 1.5) : 20 : 12 + opt.mem, pre, post, st);
};
var wbytes = function(d, b, v) {
  for (; v; ++b)
    d[b] = v, v >>>= 8;
};
var gzh = function(c, o) {
  var fn = o.filename;
  c[0] = 31, c[1] = 139, c[2] = 8, c[8] = o.level < 2 ? 4 : o.level == 9 ? 2 : 0, c[9] = 3;
  if (o.mtime != 0)
    wbytes(c, 4, Math.floor(new Date(o.mtime || Date.now()) / 1e3));
  if (fn) {
    c[3] = 8;
    for (var i2 = 0; i2 <= fn.length; ++i2)
      c[i2 + 10] = fn.charCodeAt(i2);
  }
};
var gzhl = function(o) {
  return 10 + (o.filename ? o.filename.length + 1 : 0);
};
var zlh = function(c, o) {
  var lv = o.level, fl2 = lv == 0 ? 0 : lv < 6 ? 1 : lv == 9 ? 3 : 2;
  c[0] = 120, c[1] = fl2 << 6 | (o.dictionary && 32);
  c[1] |= 31 - (c[0] << 8 | c[1]) % 31;
  if (o.dictionary) {
    var h = adler();
    h.p(o.dictionary);
    wbytes(c, 2, h.d());
  }
};
function gzipSync(data, opts) {
  if (!opts)
    opts = {};
  var c = crc(), l = data.length;
  c.p(data);
  var d = dopt(data, opts, gzhl(opts), 8), s = d.length;
  return gzh(d, opts), wbytes(d, s - 8, c.d()), wbytes(d, s - 4, l), d;
}
function zlibSync(data, opts) {
  if (!opts)
    opts = {};
  var a = adler();
  a.p(data);
  var d = dopt(data, opts, opts.dictionary ? 6 : 2, 4);
  return zlh(d, opts), wbytes(d, d.length - 4, a.d()), d;
}
var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
var tds = 0;
try {
  td.decode(et, { stream: true });
  tds = 1;
} catch (e) {
}

// assets/js/numerics/fused-multiply-add.js
var SPLITTER = 134217729;
var FACTOR_MOST = 2 ** 995;
var PRODUCT_LEAST = 2 ** -969;
var TERM_MOST = 2 ** 1e3;
var WORD = new Float64Array(1);
var HALVES = new Uint32Array(WORD.buffer);
var LOW = new Uint8Array(new Float64Array([1]).buffer)[7] === 63 ? 0 : 1;
var HIGH = 1 - LOW;
function splitHigh(x2) {
  const t = SPLITTER * x2;
  return t - (t - x2);
}

// assets/js/numerics/det-math.js
var WORD2 = new Float64Array(1);
var HALVES2 = new Uint32Array(WORD2.buffer);
var HIGH2 = new Uint8Array(new Float64Array([1]).buffer)[7] === 63 ? 1 : 0;
var LOW2 = 1 - HIGH2;
function highWord(x2) {
  WORD2[0] = x2;
  return HALVES2[HIGH2] | 0;
}
function lowWord(x2) {
  WORD2[0] = x2;
  return HALVES2[LOW2];
}
function withHighWord(x2, high) {
  WORD2[0] = x2;
  HALVES2[HIGH2] = high;
  return WORD2[0];
}
function fromWords(high, low) {
  HALVES2[HIGH2] = high;
  HALVES2[LOW2] = low;
  return WORD2[0];
}
var LN2_HI = 0.6931471803691238;
var LN2_LO = 19082149292705877e-26;
var INV_LN2 = 1.4426950408889634;
var TWO_54 = 18014398509481984;
var EXP_OVERFLOW = 709.782712893384;
var EXP_UNDERFLOW = -745.1332191019411;
var TWO_M1000 = 9332636185032189e-317;
var TWO_1023 = 898846567431158e293;
var P1 = 0.16666666666666602;
var P2 = -0.0027777777777015593;
var P3 = 6613756321437934e-20;
var P4 = -16533902205465252e-22;
var P5 = 41381367970572385e-24;
function exp(x2) {
  let hx = highWord(x2);
  const negative = hx >>> 31 & 1;
  hx &= 2147483647;
  let k = 0;
  let hi = 0;
  let lo = 0;
  if (hx >= 1082535490) {
    if (hx >= 2146435072) {
      if ((hx & 1048575 | lowWord(x2)) !== 0) return x2 + x2;
      return negative === 0 ? x2 : 0;
    }
    if (x2 > EXP_OVERFLOW) return Infinity;
    if (x2 < EXP_UNDERFLOW) return 0;
  }
  if (hx > 1071001154) {
    if (hx < 1072734898) {
      hi = negative === 0 ? x2 - LN2_HI : x2 + LN2_HI;
      lo = negative === 0 ? LN2_LO : -LN2_LO;
      k = 1 - negative - negative;
    } else {
      k = Math.trunc(INV_LN2 * x2 + (negative === 0 ? 0.5 : -0.5));
      hi = x2 - k * LN2_HI;
      lo = k * LN2_LO;
    }
    x2 = hi - lo;
  } else if (hx < 1043333120) {
    return 1 + x2;
  }
  const t = x2 * x2;
  const c = x2 - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - (x2 * c / (c - 2) - x2);
  const y = 1 - (lo - x2 * c / (2 - c) - hi);
  if (k >= -1021) {
    if (k === 1024) return y * 2 * TWO_1023;
    return y * fromWords(1023 + k << 20, 0);
  }
  return y * fromWords(1023 + (k + 1e3) << 20, 0) * TWO_M1000;
}
var LG1 = 0.6666666666666735;
var LG2 = 0.3999999999940942;
var LG3 = 0.2857142874366239;
var LG4 = 0.22222198432149784;
var LG5 = 0.1818357216161805;
var LG6 = 0.15313837699209373;
var LG7 = 0.14798198605116586;
function log(x2) {
  let hx = highWord(x2);
  let k = 0;
  if (hx < 1048576) {
    if ((hx & 2147483647 | lowWord(x2)) === 0) return -Infinity;
    if (hx < 0) return NaN;
    k -= 54;
    x2 *= TWO_54;
    hx = highWord(x2);
  }
  if (hx >= 2146435072) return x2 + x2;
  k += (hx >> 20) - 1023;
  hx &= 1048575;
  let i2 = hx + 614244 & 1048576;
  x2 = withHighWord(x2, hx | i2 ^ 1072693248);
  k += i2 >> 20;
  const f = x2 - 1;
  if ((1048575 & 2 + hx) < 3) {
    if (f === 0) {
      if (k === 0) return 0;
      return k * LN2_HI + k * LN2_LO;
    }
    const R2 = f * f * (0.5 - 0.3333333333333333 * f);
    if (k === 0) return f - R2;
    return k * LN2_HI - (R2 - k * LN2_LO - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  i2 = hx - 398458;
  const w = z * z;
  const j = 440401 - hx;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  i2 |= j;
  const R = t2 + t1;
  if (i2 > 0) {
    const hfsq = 0.5 * f * f;
    if (k === 0) return f - (hfsq - s * (hfsq + R));
    return k * LN2_HI - (hfsq - (s * (hfsq + R) + k * LN2_LO) - f);
  }
  if (k === 0) return f - s * (f - R);
  return k * LN2_HI - (s * (f - R) - k * LN2_LO - f);
}
var DD_HEAD = 0;
var DD_TAIL = 0;
function twoProduct(a, b) {
  const p = a * b;
  const aHigh = splitHigh(a);
  const bHigh = splitHigh(b);
  const aLow = a - aHigh;
  const bLow = b - bHigh;
  DD_TAIL = aHigh * bHigh - p + aHigh * bLow + aLow * bHigh + aLow * bLow;
  DD_HEAD = p;
}
var ODD_LAST = 21;
var ODD_RECIPROCALS = (() => {
  const reciprocals = new Float64Array(2 * (ODD_LAST + 1));
  for (let n = 0; n <= ODD_LAST; n++) {
    const d = 2 * n + 3;
    const head = 1 / d;
    twoProduct(head, d);
    reciprocals[2 * n] = head;
    reciprocals[2 * n + 1] = (1 - DD_HEAD - DD_TAIL) / d;
  }
  return reciprocals;
})();
var REMAINDER = new Float64Array(2);
var PIECES = new Float64Array(3);
var PIECES_REMAINDER = new Float64Array(2);
var IPIO2 = Int32Array.of(
  10680707,
  7228996,
  1387004,
  2578385,
  16069853,
  12639074,
  9804092,
  4427841,
  16666979,
  11263675,
  12935607,
  2387514,
  4345298,
  14681673,
  3074569,
  13734428,
  16653803,
  1880361,
  10960616,
  8533493,
  3062596,
  8710556,
  7349940,
  6258241,
  3772886,
  3769171,
  3798172,
  8675211,
  12450088,
  3874808,
  9961438,
  366607,
  15675153,
  9132554,
  7151469,
  3571407,
  2607881,
  12013382,
  4155038,
  6285869,
  7677882,
  13102053,
  15825725,
  473591,
  9065106,
  15363067,
  6271263,
  9264392,
  5636912,
  4652155,
  7056368,
  13614112,
  10155062,
  1944035,
  9527646,
  15080200,
  6658437,
  6231200,
  6832269,
  16767104,
  5075751,
  3212806,
  1398474,
  7579849,
  6349435,
  12618859
);
var PIO2_PIECES = Float64Array.of(
  1.570796251296997,
  7549789415861596e-23,
  5390302529957765e-30,
  3282003415807913e-37,
  1270655753080676e-44,
  12293330898111133e-52,
  27337005381646456e-60,
  21674168387780482e-67
);
var RF = new Float64Array(20);
var RQ = new Float64Array(20);
var RFQ = new Float64Array(20);
var RIQ = new Int32Array(20);
var LOG_STEPS = 128;
var EXP_STEPS = 64;
var POW_TABLE = Object.freeze((() => {
  const TWO_POW2 = new Float64Array(2048);
  for (let q = -1024; q <= 1023; q++) {
    TWO_POW2[1024 + q] = q >= -1022 ? fromWords(q + 1023 << 20, 0) : fromWords(524288 >> -1023 - q, 0);
  }
  const INV_C2 = new Float64Array(LOG_STEPS);
  const LOG_INV_C2 = new Float64Array(LOG_STEPS);
  for (let j = 0; j < LOG_STEPS; j++) {
    INV_C2[j] = 1 / (1 + (j + 0.5) / LOG_STEPS);
    LOG_INV_C2[j] = log(INV_C2[j]);
  }
  const LN2_64_HI2 = LN2_HI / EXP_STEPS;
  const LN2_64_LO2 = LN2_LO / EXP_STEPS;
  const EXP_PART2 = new Float64Array(EXP_STEPS);
  for (let i2 = 0; i2 < EXP_STEPS; i2++) EXP_PART2[i2] = exp(i2 * LN2_64_HI2 + i2 * LN2_64_LO2);
  return { TWO_POW: TWO_POW2, INV_C: INV_C2, LOG_INV_C: LOG_INV_C2, EXP_PART: EXP_PART2, LN2_HI, LN2_LO, LN2_64_HI: LN2_64_HI2, LN2_64_LO: LN2_64_LO2, INV_LN2_64: EXP_STEPS * INV_LN2 };
})());
var { TWO_POW, INV_C, LOG_INV_C, EXP_PART, LN2_64_HI, LN2_64_LO, INV_LN2_64 } = POW_TABLE;

// assets/js/utils/format-units.js
var BYTE_UNITS = Object.freeze(["B", "KB", "MB", "GB", "TB", "PB"]);
var GROUPED_INTEGER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0
});
function formatCount(value) {
  requireCount(value);
  return GROUPED_INTEGER.format(value);
}
function requireCount(value) {
  if (typeof value === "bigint") return;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError("Count must be a finite number");
  }
}
function formatCountOf(value, singular, plural = `${singular}s`) {
  return `${formatCount(value)} ${countNoun(value, singular, plural)}`;
}
function countNoun(value, singular, plural = `${singular}s`) {
  if (typeof singular !== "string" || singular.length === 0) {
    throw new TypeError("A counted noun must be non-empty text");
  }
  requireCount(value);
  return Number(value) === 1 ? singular : plural;
}
var MINUTE = 6e4;
var HOUR = 60 * MINUTE;
var DAY = 24 * HOUR;
var FORMATS = Object.freeze({
  time: { hour: "2-digit", minute: "2-digit" },
  day: { day: "numeric", month: "short" },
  date: { day: "numeric", month: "short", year: "numeric" },
  longDate: { day: "numeric", month: "long", year: "numeric" }
});

// assets/js/utils/exact-record.js
var EMPTY_KEYS = Object.freeze([]);

// assets/js/utils/listener-set.js
function reportListenerFailure(name, error) {
  console.error(`[cellucid] A listener of ${name} failed:`, error);
}
function createListenerSet(name) {
  if (typeof name !== "string" || name.trim() === "") throw new TypeError("A listener set has a name.");
  const listeners = /* @__PURE__ */ new Map();
  function tell(isCurrent, args) {
    if (listeners.size === 0) return true;
    for (const [listener, subscription] of [...listeners]) {
      if (listeners.get(listener) !== subscription) continue;
      try {
        listener(...args);
      } catch (error) {
        reportListenerFailure(name, error);
      }
      if (isCurrent !== null && !isCurrent()) return false;
    }
    return true;
  }
  return Object.freeze({
    add(listener) {
      if (typeof listener !== "function") throw new TypeError(`A listener of ${name} is a function.`);
      let subscription = listeners.get(listener);
      if (subscription === void 0) {
        subscription = {};
        listeners.set(listener, subscription);
      }
      const own = subscription;
      return () => {
        if (listeners.get(listener) === own) listeners.delete(listener);
      };
    },
    delete(listener) {
      return listeners.delete(listener);
    },
    notify(...args) {
      tell(null, args);
    },
    notifyWhile(isCurrent, ...args) {
      if (typeof isCurrent !== "function") throw new TypeError(`What keeps a notice of ${name} current is a function.`);
      return tell(isCurrent, args) && isCurrent();
    },
    clear() {
      listeners.clear();
    },
    get size() {
      return listeners.size;
    }
  });
}

// assets/js/utils/large-arrays.js
var MEMORY_PAGE_BYTES = 65536;
var MEMORY_MAX_BYTES = 2 ** 32;
function makeMemory(pages, { shared = false, wide = false } = {}) {
  if (!wide) return new WebAssembly.Memory({ initial: pages, maximum: pages, shared });
  const descriptor = { initial: BigInt(pages), maximum: BigInt(pages), shared };
  try {
    return new WebAssembly.Memory(
      /** @type {any} */
      { ...descriptor, address: "i64" }
    );
  } catch (refused) {
    try {
      return new WebAssembly.Memory(
        /** @type {any} */
        { ...descriptor, index: "i64" }
      );
    } catch {
      throw refused;
    }
  }
}
var wideMemories = null;
function wideMemoryAvailable() {
  if (wideMemories === null) {
    try {
      wideMemories = typeof /** @type {any} */
      makeMemory(1, { wide: true }).grow(0n) === "bigint";
    } catch {
      wideMemories = false;
    }
  }
  return wideMemories;
}
var ARRAY_PIECE_BYTES = 2 ** 24 * 3 * 4;
var TYPED_ARRAYS = Object.freeze({
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array
});
var memoryBuffers = /* @__PURE__ */ new WeakSet();
function allocateInMemory(ArrayType, length) {
  const bytes = length * ArrayType.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new RangeError(`A typed array holds a non-negative whole number of elements, not ${length}.`);
  }
  const wide = bytes > MEMORY_MAX_BYTES;
  if (wide && !wideMemoryAvailable()) {
    throw new RangeError(
      `${formatCountOf(bytes, "byte")} is more than one 32-bit WebAssembly memory holds (${formatCountOf(MEMORY_MAX_BYTES, "byte")}), and this browser makes no 64-bit one.`
    );
  }
  const memory = makeMemory(Math.ceil(bytes / MEMORY_PAGE_BYTES), { wide });
  memoryBuffers.add(memory.buffer);
  return new ArrayType(memory.buffer, 0, length);
}
function allocateLargeArray(ArrayType, length) {
  try {
    return new ArrayType(length);
  } catch (refused) {
    if (!(refused instanceof RangeError) || typeof WebAssembly?.Memory !== "function") throw refused;
    try {
      return allocateInMemory(ArrayType, length);
    } catch {
      throw refused;
    }
  }
}
var allocationListeners = createListenerSet("the allocations of this thread");
function allocateTypedArray(ArrayType, length, label) {
  const bytes = length * ArrayType.BYTES_PER_ELEMENT;
  let array;
  try {
    array = allocateLargeArray(ArrayType, length);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    allocationListeners.notify(bytes, false);
    const failure = (
      /** @type {RangeError & {code?: string, bytes?: number}} */
      new RangeError(
        `${label} needs ${formatCountOf(bytes, "byte")}, more memory than the browser could allocate.`
      )
    );
    failure.code = "TOO_LARGE";
    failure.bytes = bytes;
    throw failure;
  }
  allocationListeners.notify(bytes, true);
  return array;
}

// assets/js/formats/zarr/format-v2.js
var ITEM_SIZES = Object.freeze({ b1: 1, i1: 1, u1: 1, i2: 2, u2: 2, i4: 4, u4: 4, i8: 8, u8: 8, f2: 2, f4: 4, f8: 8 });
var VLEN_UTF8 = Object.freeze({ id: "vlen-utf8" });
function itemSizeOf(dtype) {
  if (dtype === "|O") return null;
  if (Array.isArray(dtype)) {
    return dtype.reduce((sum, [, type, shape = []]) => sum + itemSizeOf(type) * shape.reduce((product, extent) => product * extent, 1), 0);
  }
  if (/^[<>]U\d+$/.test(dtype)) return 4 * Number(dtype.slice(2));
  const size = ITEM_SIZES[dtype.slice(1)];
  if (size === void 0) throw new TypeError(`The Zarr dtype '${dtype}' is not one this writer writes.`);
  return size;
}
function defaultFillOf(dtype) {
  if (dtype === "|O") return "";
  if (Array.isArray(dtype) || /^[<>]U/.test(dtype)) return null;
  if (dtype.endsWith("b1")) return false;
  return 0;
}
function vlenUtf8Chunk(values) {
  const encoder = new TextEncoder();
  const encoded = values.map((value) => encoder.encode(value ?? ""));
  const total = 4 + encoded.reduce((sum, bytes) => sum + 4 + bytes.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, values.length, true);
  let offset = 4;
  for (const bytes of encoded) {
    view.setUint32(offset, bytes.length, true);
    out.set(bytes, offset + 4);
    offset += 4 + bytes.length;
  }
  return out;
}
function v2ArrayDocument({ shape, chunks, dtype, fill = defaultFillOf(dtype), order = "C", filters = null, compressor = null }) {
  return {
    chunks,
    compressor,
    dimension_separator: ".",
    dtype,
    fill_value: fill,
    filters,
    order,
    shape,
    zarr_format: 2
  };
}

// assets/js/formats/zarr/format-v3.js
var DATA_TYPES = Object.freeze({
  "|b1": "bool",
  "|i1": "int8",
  "<i2": "int16",
  "<i4": "int32",
  "<i8": "int64",
  "|u1": "uint8",
  "<u2": "uint16",
  "<u4": "uint32",
  "<u8": "uint64",
  "<f2": "float16",
  "<f4": "float32",
  "<f8": "float64",
  "|O": "string"
});
var CHUNK_KEY_ENCODING = Object.freeze({ name: "default", configuration: Object.freeze({ separator: "/" }) });
function v3DataType(dtype) {
  if (Array.isArray(dtype)) {
    return {
      name: "structured",
      configuration: {
        fields: dtype.map(([name2, type, shape = []]) => {
          if (shape.length > 0) throw new TypeError(`The record field '${name2}' holds an array of values, which Zarr v3 cannot store.`);
          return [name2, v3DataType(type)];
        })
      }
    };
  }
  const unicode = /^<U(\d+)$/.exec(dtype);
  if (unicode !== null) return { name: "fixed_length_utf32", configuration: { length_bytes: 4 * Number(unicode[1]) } };
  const name = DATA_TYPES[dtype];
  if (name === void 0) throw new TypeError(`The Zarr dtype '${dtype}' is not one this writer writes.`);
  return name;
}
function v3FillValue(fill, dtype) {
  if (Array.isArray(dtype)) {
    if (fill !== null) throw new TypeError("A record array is filled with zero bytes.");
    return zeroBase64(itemSizeOf(dtype));
  }
  if (/^<U/.test(dtype)) {
    if (fill !== null && fill !== "") throw new TypeError("Fixed-width text is filled with empty strings.");
    return "";
  }
  if (typeof fill === "number") {
    if (Number.isNaN(fill)) return "NaN";
    if (!Number.isFinite(fill)) return fill > 0 ? "Infinity" : "-Infinity";
  }
  return fill;
}
function zeroBase64(count) {
  return "A".repeat(4 * Math.floor(count / 3)) + ["", "AA==", "AAA="][count % 3];
}
function v3Codecs(dtype, { shuffle, level }) {
  const codecs = [serializerOf(dtype)];
  if (level === null) return codecs;
  if (shuffle) {
    codecs.push({ name: "blosc", configuration: { typesize: itemSizeOf(dtype), cname: "zlib", clevel: level, shuffle: "shuffle", blocksize: 0 } });
  } else {
    codecs.push({ name: "gzip", configuration: { level } });
  }
  return codecs;
}
function serializerOf(dtype) {
  if (dtype === "|O") return { name: "vlen-utf8", configuration: {} };
  return Array.isArray(dtype) || itemSizeOf(dtype) > 1 ? { name: "bytes", configuration: { endian: "little" } } : { name: "bytes" };
}
function v3ChunkKey(coords) {
  return ["c", ...coords].join("/");
}
function v3ArrayDocument({ shape, chunks, dtype, fill, codecs, attrs }) {
  return {
    shape,
    data_type: v3DataType(dtype),
    chunk_grid: { name: "regular", configuration: { chunk_shape: chunks } },
    chunk_key_encoding: CHUNK_KEY_ENCODING,
    fill_value: v3FillValue(fill, dtype),
    codecs,
    attributes: attrs,
    zarr_format: 3,
    node_type: "array",
    storage_transformers: []
  };
}
function v3GroupDocument(attrs) {
  return { attributes: attrs, zarr_format: 3, node_type: "group" };
}
function v3ConsolidatedEntry(document) {
  if (document.node_type !== "group") return document;
  const { attributes, zarr_format: format, node_type: type } = document;
  return { attributes, zarr_format: format, consolidated_metadata: inlineMetadata({}), node_type: type };
}
function v3ConsolidatedRoot(rootAttrs, entries) {
  return { attributes: rootAttrs, zarr_format: 3, consolidated_metadata: inlineMetadata(entries), node_type: "group" };
}
function inlineMetadata(metadata) {
  return { kind: "inline", must_understand: false, metadata };
}

// assets/js/formats/zarr/writer.js
function byteShuffle(bytes, typesize) {
  const out = new Uint8Array(bytes.length);
  const count = Math.floor(bytes.length / typesize);
  if (typesize === 4 && bytes.byteOffset % 4 === 0) {
    const words = new Uint32Array(bytes.buffer, bytes.byteOffset, count);
    for (let i2 = 0; i2 < count; i2++) {
      const word = words[i2];
      out[i2] = word & 255;
      out[count + i2] = word >>> 8 & 255;
      out[2 * count + i2] = word >>> 16 & 255;
      out[3 * count + i2] = word >>> 24;
    }
  } else {
    for (let byte = 0; byte < typesize; byte++) {
      const lane = byte * count;
      for (let i2 = 0, from = byte; i2 < count; i2++, from += typesize) out[lane + i2] = bytes[from];
    }
  }
  const done = count * typesize;
  if (done < bytes.length) out.set(bytes.subarray(done), done);
  return out;
}
var BLOSC_HEADER_BYTES = 16;
var BLOSC_SHUFFLE = 1;
var BLOSC_COPIED = 2;
var BLOSC_NO_SPLIT = 16;
var BLOSC_ZLIB = 3 << 5;
var BLOSC_MIN_BUFFER = 128;
var BLOSC_MAX_SPLITS = 16;
var BLOSC_MIN_SPLIT_VALUES = 128;
function bloscSplits(typesize, block) {
  return typesize <= BLOSC_MAX_SPLITS && Math.floor(block / typesize) >= BLOSC_MIN_SPLIT_VALUES;
}
var BLOSC_ZLIB_BLOCKS = Object.freeze([16, 32, 64, 128, 256, 256, 512, 512, 512, 1024].map((kib) => kib * 1024));
function bloscBlockSize(bytes, typesize, level) {
  let block = bytes;
  if (bytes >= 32 * 1024) block = BLOSC_ZLIB_BLOCKS[level];
  if (level > 0 && bloscSplits(typesize, block)) block = Math.min(Math.max(Math.min(block, 256 * 1024) * typesize, 64 * 1024), 1024 * 1024);
  block = Math.min(block, bytes);
  if (block > typesize) block = Math.floor(block / typesize) * typesize;
  return block;
}
function bloscFrame(bytes, typesize, level) {
  if (!Number.isInteger(level) || level < 0 || level > 9) throw new RangeError(`A Blosc level is 0 to 9, not ${level}.`);
  if (!Number.isInteger(typesize) || typesize < 1 || typesize > 255) throw new RangeError(`A Blosc frame holds values of 1 to 255 bytes, not ${typesize}.`);
  const size = bytes.length;
  const block = bloscBlockSize(size, typesize, level);
  const flags = BLOSC_SHUFFLE | (bloscSplits(typesize, block) ? 0 : BLOSC_NO_SPLIT) | BLOSC_ZLIB;
  if (size < BLOSC_MIN_BUFFER || level === 0) return bloscCopy(bytes, typesize, block, flags);
  const blocks = Math.ceil(size / block);
  const limit = size + BLOSC_HEADER_BYTES;
  const starts = new Array(blocks);
  const streams = [];
  let written = BLOSC_HEADER_BYTES + 4 * blocks;
  for (let index = 0; index < blocks; index++) {
    starts[index] = written;
    const first = index * block;
    const length = Math.min(block, size - first);
    const shuffled = byteShuffle(bytes.subarray(first, first + length), typesize);
    const count = (flags & BLOSC_NO_SPLIT) === 0 && length === block ? typesize : 1;
    const each = length / count;
    for (let stream = 0; stream < count; stream++) {
      written += 4;
      const room = Math.min(each, limit - written);
      if (room <= 0) return bloscCopy(bytes, typesize, block, flags);
      const plane = shuffled.subarray(stream * each, (stream + 1) * each);
      let stored = zlibSync(plane, { level });
      if (stored.length > room || stored.length >= each) {
        if (written + each > limit) return bloscCopy(bytes, typesize, block, flags);
        stored = plane;
      }
      streams.push(stored);
      written += stored.length;
    }
  }
  const frame = allocateTypedArray(Uint8Array, written, "A Blosc frame being written");
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  bloscHeader(view, flags, typesize, size, block, written);
  starts.forEach((start, index) => view.setUint32(BLOSC_HEADER_BYTES + 4 * index, start, true));
  let at = BLOSC_HEADER_BYTES + 4 * blocks;
  for (const stored of streams) {
    view.setUint32(at, stored.length, true);
    frame.set(stored, at + 4);
    at += 4 + stored.length;
  }
  return frame;
}
function bloscCopy(bytes, typesize, block, flags) {
  const frame = allocateTypedArray(Uint8Array, BLOSC_HEADER_BYTES + bytes.length, "A Blosc frame being written");
  bloscHeader(new DataView(frame.buffer, frame.byteOffset, BLOSC_HEADER_BYTES), flags | BLOSC_COPIED, typesize, bytes.length, block, frame.length);
  frame.set(bytes, BLOSC_HEADER_BYTES);
  return frame;
}
function bloscHeader(view, flags, typesize, size, block, total) {
  view.setUint8(0, 2);
  view.setUint8(1, 1);
  view.setUint8(2, flags);
  view.setUint8(3, typesize);
  view.setUint32(4, size, true);
  view.setUint32(8, block, true);
  view.setUint32(12, total, true);
}
function encodeChunk(values, { filters, compressor }) {
  let bytes = values;
  for (const filter of filters ?? []) {
    if (filter.id === "vlen-utf8") bytes = vlenUtf8Chunk(bytes);
    else if (filter.id === "shuffle") bytes = byteShuffle(bytes, filter.elementsize);
    else throw new TypeError(`The Zarr filter '${filter.id}' is not one this writer writes.`);
  }
  if (compressor === null) return bytes;
  switch (compressor.id) {
    case "zlib":
      return zlibSync(bytes, { level: compressor.level });
    case "gzip":
      return gzipSync(bytes, { level: compressor.level, mtime: 0 });
    case "blosc":
      if (compressor.cname !== "zlib" || compressor.shuffle !== 1 || compressor.blocksize !== 0) {
        throw new TypeError("This writer writes Blosc frames of zlib streams, byte-shuffled, in blocks of the automatic size.");
      }
      return bloscFrame(bytes, compressor.typesize, compressor.clevel);
    default:
      throw new TypeError(`The Zarr compressor '${compressor.id}' is not one this writer writes.`);
  }
}
function keyOf(path, name) {
  return path === "" ? name : `${path}/${name}`;
}
function nodeOf(key) {
  const slash = key.lastIndexOf("/");
  return slash < 0 ? "" : key.slice(0, slash);
}
function pathOrder(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
var ZARR_V2 = Object.freeze({
  version: 2,
  group: (path, attrs) => [[keyOf(path, ".zgroup"), { zarr_format: 2 }], [keyOf(path, ".zattrs"), attrs]],
  array(path, { shape, chunks, dtype, fill, order, filters, compressor, attrs }) {
    return {
      documents: [[keyOf(path, ".zarray"), v2ArrayDocument({ shape, chunks, dtype, fill, order, filters, compressor })], [keyOf(path, ".zattrs"), attrs]],
      codecs: { filters, compressor }
    };
  },
  declaring: (path) => [keyOf(path, ".zgroup"), keyOf(path, ".zarray")],
  chunkKey: (coords) => coords.length === 0 ? "0" : coords.join("."),
  consolidated: (documents) => [".zmetadata", { metadata: Object.fromEntries(documents), zarr_consolidated_format: 1 }]
});
var ZARR_V3 = Object.freeze({
  version: 3,
  group: (path, attrs) => [[keyOf(path, "zarr.json"), v3GroupDocument(attrs)]],
  array(path, { shape, chunks, dtype, fill, filters, compressor, attrs }) {
    if (compressor !== null && compressor.id !== "zlib") throw new TypeError(`${path}: arrays are declared with zlib, not '${compressor.id}'.`);
    const shuffle = (filters ?? []).some((filter) => filter.id === "shuffle");
    const codecs = v3Codecs(dtype, { shuffle, level: compressor?.level ?? null });
    return { documents: [[keyOf(path, "zarr.json"), v3ArrayDocument({ shape, chunks, dtype, fill, codecs, attrs })]], codecs: v3Encoding(codecs) };
  },
  declaring: (path) => [keyOf(path, "zarr.json")],
  chunkKey: v3ChunkKey,
  consolidated(documents) {
    const nodes = [...documents.keys()].filter((key) => key !== "zarr.json").map((key) => [nodeOf(key), documents.get(key)]);
    nodes.sort(([a], [b]) => pathOrder(a, b));
    const entries = Object.fromEntries(nodes.map(([node, document]) => [node, v3ConsolidatedEntry(document)]));
    return ["zarr.json", v3ConsolidatedRoot(documents.get("zarr.json")?.attributes ?? {}, entries)];
  }
});
function v3Encoding(codecs) {
  const filters = codecs[0].name === "vlen-utf8" ? [VLEN_UTF8] : null;
  const compressor = codecs[1];
  if (compressor === void 0) return { filters, compressor: null };
  if (compressor.name === "gzip") return { filters, compressor: { id: "gzip", level: compressor.configuration.level } };
  const { typesize, clevel } = compressor.configuration;
  return { filters, compressor: { id: "blosc", cname: "zlib", clevel, shuffle: 1, typesize, blocksize: 0 } };
}
var STORE_FORMATS = Object.freeze({ 2: ZARR_V2, 3: ZARR_V3 });

// assets/js/formats/zarr/encode-task.js
function encodeChunk2({ values, codecs }) {
  return { bytes: encodeChunk(values, codecs) };
}
export {
  encodeChunk2 as encodeChunk
};
//# sourceMappingURL=encode-task.49770a76824f.js.map
