// 颜色工具：设置页与主窗口共用的颜色换算。

export type RgbChannel = 'r' | 'g' | 'b';
export type RgbValue = Record<RgbChannel, number>;
export type HsvValue = {
  h: number;
  s: number;
  v: number;
};

export function normalizeColor(color: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : '#ffffff';
}

export function colorToRgb(color: string): string {
  const normalized = normalizeColor(color);
  const value = normalized.slice(1);
  return `${parseInt(value.slice(0, 2), 16)} ${parseInt(value.slice(2, 4), 16)} ${parseInt(value.slice(4, 6), 16)}`;
}

export function colorToRgbValue(color: string): RgbValue {
  const normalized = normalizeColor(color);
  return {
    r: parseInt(normalized.slice(1, 3), 16),
    g: parseInt(normalized.slice(3, 5), 16),
    b: parseInt(normalized.slice(5, 7), 16),
  };
}

export function rgbValueToColor(value: RgbValue): string {
  return `#${value.r.toString(16).padStart(2, '0')}${value.g.toString(16).padStart(2, '0')}${value.b.toString(16).padStart(2, '0')}`;
}

export function rgbToHsv({ r, g, b }: RgbValue): HsvValue {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let hue = 0;

  if (delta !== 0) {
    if (max === red) {
      hue = ((green - blue) / delta) % 6;
    } else if (max === green) {
      hue = (blue - red) / delta + 2;
    } else {
      hue = (red - green) / delta + 4;
    }
    hue = Math.round(hue * 60);
    if (hue < 0) {
      hue += 360;
    }
  }

  return {
    h: hue,
    s: max === 0 ? 0 : delta / max,
    v: max,
  };
}

export function hsvToRgb({ h, s, v }: HsvValue): RgbValue {
  const chroma = v * s;
  const hueSegment = h / 60;
  const secondary = chroma * (1 - Math.abs((hueSegment % 2) - 1));
  const match = v - chroma;
  let red = 0;
  let green = 0;
  let blue = 0;

  if (hueSegment >= 0 && hueSegment < 1) {
    red = chroma;
    green = secondary;
  } else if (hueSegment < 2) {
    red = secondary;
    green = chroma;
  } else if (hueSegment < 3) {
    green = chroma;
    blue = secondary;
  } else if (hueSegment < 4) {
    green = secondary;
    blue = chroma;
  } else if (hueSegment < 5) {
    red = secondary;
    blue = chroma;
  } else {
    red = chroma;
    blue = secondary;
  }

  return {
    r: Math.round((red + match) * 255),
    g: Math.round((green + match) * 255),
    b: Math.round((blue + match) * 255),
  };
}

export function colorToHsv(color: string): HsvValue {
  return rgbToHsv(colorToRgbValue(color));
}

export function hsvToColor(value: HsvValue): string {
  return rgbValueToColor(hsvToRgb(value));
}

export function clampColorChannel(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.min(255, Math.max(0, Math.round(parsed)));
}

export function clampHue(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.min(359, Math.max(0, Math.round(parsed)));
}
