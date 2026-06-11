/*
 * Synchronous GIF encoder (no Web Workers, no CSP issues).
 * Ported/condensed from the classic jsgif (NeuQuant + LZWEncoder + GIFEncoder),
 * originally based on Kevin Weiner's AnimatedGifEncoder (public domain).
 * Exposes window.EagleGifEncoder.encode({ width, height, delayMs, repeat, frames }).
 */
(() => {
  function NeuQuant(pixels, sample) {
    const ncycles = 100;
    const netsize = 256;
    const maxnetpos = netsize - 1;
    const netbiasshift = 4;
    const intbiasshift = 16;
    const intbias = 1 << intbiasshift;
    const gammashift = 10;
    const betashift = 10;
    const beta = intbias >> betashift;
    const betagamma = intbias << (gammashift - betashift);
    const initrad = netsize >> 3;
    const radiusbiasshift = 6;
    const radiusbias = 1 << radiusbiasshift;
    const initradius = initrad * radiusbias;
    const radiusdec = 30;
    const alphabiasshift = 10;
    const initalpha = 1 << alphabiasshift;
    const radbiasshift = 8;
    const radbias = 1 << radbiasshift;
    const alpharadbshift = alphabiasshift + radbiasshift;
    const alpharadbias = 1 << alpharadbshift;
    const prime1 = 499;
    const prime2 = 491;
    const prime3 = 487;
    const prime4 = 503;
    const minpicturebytes = 3 * prime4;

    let alphadec;
    const network = [];
    const netindex = new Int32Array(256);
    const bias = new Int32Array(netsize);
    const freq = new Int32Array(netsize);
    const radpower = new Int32Array(netsize >> 3);

    function init() {
      for (let i = 0; i < netsize; i++) {
        const v = (i << (netbiasshift + 8)) / netsize;
        network[i] = new Float64Array([v, v, v, 0]);
        freq[i] = intbias / netsize;
        bias[i] = 0;
      }
    }

    function unbiasnet() {
      for (let i = 0; i < netsize; i++) {
        network[i][0] >>= netbiasshift;
        network[i][1] >>= netbiasshift;
        network[i][2] >>= netbiasshift;
        network[i][3] = i;
      }
    }

    function altersingle(alpha, i, b, g, r) {
      network[i][0] -= (alpha * (network[i][0] - b)) / initalpha;
      network[i][1] -= (alpha * (network[i][1] - g)) / initalpha;
      network[i][2] -= (alpha * (network[i][2] - r)) / initalpha;
    }

    function alterneigh(radius, i, b, g, r) {
      const lo = Math.abs(i - radius);
      const hi = Math.min(i + radius, netsize);
      let j = i + 1;
      let k = i - 1;
      let m = 1;
      while (j < hi || k > lo) {
        const a = radpower[m++];
        if (j < hi) {
          const p = network[j++];
          p[0] -= (a * (p[0] - b)) / alpharadbias;
          p[1] -= (a * (p[1] - g)) / alpharadbias;
          p[2] -= (a * (p[2] - r)) / alpharadbias;
        }
        if (k > lo) {
          const p = network[k--];
          p[0] -= (a * (p[0] - b)) / alpharadbias;
          p[1] -= (a * (p[1] - g)) / alpharadbias;
          p[2] -= (a * (p[2] - r)) / alpharadbias;
        }
      }
    }

    function contest(b, g, r) {
      let bestd = ~(1 << 31);
      let bestbiasd = bestd;
      let bestpos = -1;
      let bestbiaspos = bestpos;
      for (let i = 0; i < netsize; i++) {
        const n = network[i];
        let dist = Math.abs(n[0] - b) + Math.abs(n[1] - g) + Math.abs(n[2] - r);
        if (dist < bestd) {
          bestd = dist;
          bestpos = i;
        }
        const biasdist = dist - (bias[i] >> (intbiasshift - netbiasshift));
        if (biasdist < bestbiasd) {
          bestbiasd = biasdist;
          bestbiaspos = i;
        }
        const betafreq = freq[i] >> betashift;
        freq[i] -= betafreq;
        bias[i] += betafreq << gammashift;
      }
      freq[bestpos] += beta;
      bias[bestpos] -= betagamma;
      return bestbiaspos;
    }

    function inxbuild() {
      let previouscol = 0;
      let startpos = 0;
      for (let i = 0; i < netsize; i++) {
        const p = network[i];
        let smallpos = i;
        let smallval = p[1];
        for (let j = i + 1; j < netsize; j++) {
          const q = network[j];
          if (q[1] < smallval) {
            smallpos = j;
            smallval = q[1];
          }
        }
        const q = network[smallpos];
        if (i !== smallpos) {
          let t = q[0];
          q[0] = p[0];
          p[0] = t;
          t = q[1];
          q[1] = p[1];
          p[1] = t;
          t = q[2];
          q[2] = p[2];
          p[2] = t;
          t = q[3];
          q[3] = p[3];
          p[3] = t;
        }
        if (smallval !== previouscol) {
          netindex[previouscol] = (startpos + i) >> 1;
          for (let j = previouscol + 1; j < smallval; j++) {
            netindex[j] = i;
          }
          previouscol = smallval;
          startpos = i;
        }
      }
      netindex[previouscol] = (startpos + maxnetpos) >> 1;
      for (let j = previouscol + 1; j < 256; j++) {
        netindex[j] = maxnetpos;
      }
    }

    function inxsearch(b, g, r) {
      let bestd = 1000;
      let best = -1;
      let i = netindex[g];
      let j = i - 1;
      while (i < netsize || j >= 0) {
        if (i < netsize) {
          const p = network[i];
          let dist = p[1] - g;
          if (dist >= bestd) {
            i = netsize;
          } else {
            i++;
            if (dist < 0) dist = -dist;
            let a = p[0] - b;
            if (a < 0) a = -a;
            dist += a;
            if (dist < bestd) {
              a = p[2] - r;
              if (a < 0) a = -a;
              dist += a;
              if (dist < bestd) {
                bestd = dist;
                best = p[3];
              }
            }
          }
        }
        if (j >= 0) {
          const p = network[j];
          let dist = g - p[1];
          if (dist >= bestd) {
            j = -1;
          } else {
            j--;
            if (dist < 0) dist = -dist;
            let a = p[0] - b;
            if (a < 0) a = -a;
            dist += a;
            if (dist < bestd) {
              a = p[2] - r;
              if (a < 0) a = -a;
              dist += a;
              if (dist < bestd) {
                bestd = dist;
                best = p[3];
              }
            }
          }
        }
      }
      return best;
    }

    function learn() {
      const lengthcount = pixels.length;
      const alphadecVal = 30 + (sample - 1) / 3;
      alphadec = alphadecVal;
      const samplepixels = lengthcount / (3 * sample);
      let delta = ~~(samplepixels / ncycles);
      let alpha = initalpha;
      let radius = initradius;
      let rad = radius >> radiusbiasshift;
      if (rad <= 1) rad = 0;
      for (let i = 0; i < rad; i++) {
        radpower[i] = alpha * (((rad * rad - i * i) * radbias) / (rad * rad));
      }

      let step;
      if (lengthcount < minpicturebytes) {
        sample = 1;
        step = 3;
      } else if (lengthcount % prime1 !== 0) {
        step = 3 * prime1;
      } else if (lengthcount % prime2 !== 0) {
        step = 3 * prime2;
      } else if (lengthcount % prime3 !== 0) {
        step = 3 * prime3;
      } else {
        step = 3 * prime4;
      }

      let pix = 0;
      let i = 0;
      if (delta === 0) delta = 1;
      while (i < samplepixels) {
        const b = (pixels[pix] & 0xff) << netbiasshift;
        const g = (pixels[pix + 1] & 0xff) << netbiasshift;
        const r = (pixels[pix + 2] & 0xff) << netbiasshift;
        const j = contest(b, g, r);
        altersingle(alpha, j, b, g, r);
        if (rad !== 0) alterneigh(rad, j, b, g, r);
        pix += step;
        if (pix >= lengthcount) pix -= lengthcount;
        i++;
        if (i % delta === 0) {
          alpha -= alpha / alphadec;
          radius -= radius / radiusdec;
          rad = radius >> radiusbiasshift;
          if (rad <= 1) rad = 0;
          for (let k = 0; k < rad; k++) {
            radpower[k] = alpha * (((rad * rad - k * k) * radbias) / (rad * rad));
          }
        }
      }
    }

    this.buildColormap = function () {
      init();
      learn();
      unbiasnet();
      inxbuild();
    };

    this.getColormap = function () {
      const map = [];
      const index = [];
      for (let i = 0; i < netsize; i++) index[network[i][3]] = i;
      let k = 0;
      for (let l = 0; l < netsize; l++) {
        const j = index[l];
        map[k++] = network[j][0];
        map[k++] = network[j][1];
        map[k++] = network[j][2];
      }
      return map;
    };

    this.lookupRGB = inxsearch;
  }

  function LZWEncoder(width, height, pixels, colorDepth) {
    const EOF = -1;
    const imgW = width;
    const imgH = height;
    const pixAry = pixels;
    const initCodeSize = Math.max(2, colorDepth);
    const BITS = 12;
    const HSIZE = 5003;
    let n_bits;
    let maxbits;
    let maxcode;
    let maxmaxcode;
    const htab = new Int32Array(HSIZE);
    const codetab = new Int32Array(HSIZE);
    let free_ent = 0;
    let clear_flg = false;
    let g_init_bits;
    let ClearCode;
    let EOFCode;
    let cur_accum = 0;
    let cur_bits = 0;
    const masks = [
      0x0000, 0x0001, 0x0003, 0x0007, 0x000f, 0x001f, 0x003f, 0x007f, 0x00ff,
      0x01ff, 0x03ff, 0x07ff, 0x0fff, 0x1fff, 0x3fff, 0x7fff, 0xffff
    ];
    let a_count;
    const accum = new Uint8Array(256);
    let remaining;
    let curPixel;

    function MAXCODE(bits) {
      return (1 << bits) - 1;
    }

    function char_out(c, outs) {
      accum[a_count++] = c;
      if (a_count >= 254) flush_char(outs);
    }

    function cl_block(outs) {
      cl_hash(HSIZE);
      free_ent = ClearCode + 2;
      clear_flg = true;
      output(ClearCode, outs);
    }

    function cl_hash(hsize) {
      for (let i = 0; i < hsize; i++) htab[i] = -1;
    }

    function flush_char(outs) {
      if (a_count > 0) {
        outs.writeByte(a_count);
        outs.writeBytes(accum, 0, a_count);
        a_count = 0;
      }
    }

    function nextPixel() {
      if (remaining === 0) return EOF;
      remaining--;
      const pix = pixAry[curPixel++];
      return pix & 0xff;
    }

    function output(code, outs) {
      cur_accum &= masks[cur_bits];
      if (cur_bits > 0) cur_accum |= code << cur_bits;
      else cur_accum = code;
      cur_bits += n_bits;
      while (cur_bits >= 8) {
        char_out((cur_accum & 0xff), outs);
        cur_accum >>= 8;
        cur_bits -= 8;
      }
      if (free_ent > maxcode || clear_flg) {
        if (clear_flg) {
          maxcode = MAXCODE((n_bits = g_init_bits));
          clear_flg = false;
        } else {
          n_bits++;
          maxcode = n_bits === maxbits ? maxmaxcode : MAXCODE(n_bits);
        }
      }
      if (code === EOFCode) {
        while (cur_bits > 0) {
          char_out((cur_accum & 0xff), outs);
          cur_accum >>= 8;
          cur_bits -= 8;
        }
        flush_char(outs);
      }
    }

    function compress(init_bits, outs) {
      let fcode;
      let c;
      let i;
      let ent;
      let disp;
      let hsize_reg;
      let hshift;
      g_init_bits = init_bits;
      clear_flg = false;
      n_bits = g_init_bits;
      maxcode = MAXCODE(n_bits);
      ClearCode = 1 << (init_bits - 1);
      EOFCode = ClearCode + 1;
      free_ent = ClearCode + 2;
      a_count = 0;
      ent = nextPixel();
      hshift = 0;
      for (fcode = HSIZE; fcode < 65536; fcode *= 2) hshift++;
      hshift = 8 - hshift;
      hsize_reg = HSIZE;
      cl_hash(hsize_reg);
      output(ClearCode, outs);

      outer: while ((c = nextPixel()) !== EOF) {
        fcode = (c << maxbits) + ent;
        i = (c << hshift) ^ ent;
        if (htab[i] === fcode) {
          ent = codetab[i];
          continue;
        } else if (htab[i] >= 0) {
          disp = hsize_reg - i;
          if (i === 0) disp = 1;
          do {
            if ((i -= disp) < 0) i += hsize_reg;
            if (htab[i] === fcode) {
              ent = codetab[i];
              continue outer;
            }
          } while (htab[i] >= 0);
        }
        output(ent, outs);
        ent = c;
        if (free_ent < 1 << BITS) {
          codetab[i] = free_ent++;
          htab[i] = fcode;
        } else {
          cl_block(outs);
        }
      }
      output(ent, outs);
      output(EOFCode, outs);
    }

    this.encode = function (outs) {
      outs.writeByte(initCodeSize);
      remaining = imgW * imgH;
      curPixel = 0;
      maxbits = BITS;
      maxmaxcode = 1 << BITS;
      compress(initCodeSize + 1, outs);
      outs.writeByte(0);
    };
  }

  function ByteArray() {
    this.data = [];
  }
  ByteArray.prototype.writeByte = function (val) {
    this.data.push(val & 0xff);
  };
  ByteArray.prototype.writeUTFBytes = function (str) {
    for (let i = 0; i < str.length; i++) this.writeByte(str.charCodeAt(i));
  };
  ByteArray.prototype.writeBytes = function (arr, offset, length) {
    const off = offset || 0;
    const len = length || arr.length;
    for (let i = off; i < off + len; i++) this.writeByte(arr[i]);
  };

  function encode(options) {
    const width = options.width;
    const height = options.height;
    const delayMs = options.delayMs || 100;
    const repeat = options.repeat == null ? 0 : options.repeat;
    const sample = options.sample || 10;
    const frames = options.frames || [];

    const out = new ByteArray();
    out.writeUTFBytes("GIF89a");
    writeUint16(out, width);
    writeUint16(out, height);
    out.writeByte(0x70);
    out.writeByte(0);
    out.writeByte(0);

    if (repeat >= 0) {
      out.writeByte(0x21);
      out.writeByte(0xff);
      out.writeByte(0x0b);
      out.writeUTFBytes("NETSCAPE2.0");
      out.writeByte(0x03);
      out.writeByte(0x01);
      writeUint16(out, repeat);
      out.writeByte(0);
    }

    for (const rgba of frames) {
      encodeFrame(out, rgba, width, height, delayMs, sample);
    }

    out.writeByte(0x3b);
    return new Uint8Array(out.data);
  }

  function encodeFrame(out, rgba, width, height, delayMs, sample) {
    const nPix = width * height;
    const rgbPixels = new Uint8Array(nPix * 3);
    for (let i = 0, j = 0; i < nPix; i++) {
      rgbPixels[j++] = rgba[i * 4];
      rgbPixels[j++] = rgba[i * 4 + 1];
      rgbPixels[j++] = rgba[i * 4 + 2];
    }

    const nq = new NeuQuant(rgbPixels, sample);
    nq.buildColormap();
    const colorTab = nq.getColormap();

    const indexedPixels = new Uint8Array(nPix);
    for (let i = 0; i < nPix; i++) {
      const b = rgbPixels[i * 3] & 0xff;
      const g = rgbPixels[i * 3 + 1] & 0xff;
      const r = rgbPixels[i * 3 + 2] & 0xff;
      indexedPixels[i] = nq.lookupRGB(b, g, r);
    }

    out.writeByte(0x21);
    out.writeByte(0xf9);
    out.writeByte(0x04);
    out.writeByte(0x00);
    writeUint16(out, Math.round(delayMs / 10));
    out.writeByte(0x00);
    out.writeByte(0x00);

    out.writeByte(0x2c);
    writeUint16(out, 0);
    writeUint16(out, 0);
    writeUint16(out, width);
    writeUint16(out, height);
    out.writeByte(0x80 | 0x07);

    for (let i = 0; i < 256; i++) {
      out.writeByte(colorTab[i * 3] || 0);
      out.writeByte(colorTab[i * 3 + 1] || 0);
      out.writeByte(colorTab[i * 3 + 2] || 0);
    }

    const lzw = new LZWEncoder(width, height, indexedPixels, 8);
    lzw.encode(out);
  }

  function writeUint16(out, value) {
    out.writeByte(value & 0xff);
    out.writeByte((value >> 8) & 0xff);
  }

  window.EagleGifEncoder = { encode };
})();
