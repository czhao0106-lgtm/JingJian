// Linear-light transforms are not assumed. Input and output are 16-bit full range RGB code values.
// The UI uses the same affine matrix and trilinear sampling in normalized coordinates.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <immintrin.h>
using u16 = uint16_t;
static inline __m128 mixv(__m128 a, __m128 b, __m128 s)
{
    return _mm_add_ps(a, _mm_mul_ps(_mm_sub_ps(b, a), s));
}
static inline __m128 read3(const u16 *p)
{
    return _mm_set_ps(0.f, (float)p[2], (float)p[1], (float)p[0]);
}
static inline __m128 bilerp(const u16 *src, int w, int h, float sx, float sy)
{
    sx = std::clamp(sx, 0.f, (float)(w - 1));
    sy = std::clamp(sy, 0.f, (float)(h - 1));
    int i = (int)sx, j = (int)sy;
    int right = i < w - 1 ? 3 : 0, down = j < h - 1 ? 3 * w : 0;
    auto fx = _mm_set1_ps(sx - i), fy = _mm_set1_ps(sy - j);
    const u16 *a = src + (j * w + i) * 3;
    const u16 *b = a + down;
    return mixv(mixv(read3(a), read3(a + right), fx), mixv(read3(b), read3(b + right), fx), fy);
}
static inline __m128 fetch(const float *p)
{
    return _mm_loadu_ps(p);
}
static inline __m128 lut3(const float *lut, int n, __m128 rgb)
{
    __m128 coords = _mm_mul_ps(rgb, _mm_set1_ps(float(n - 1) / 65535.f));
    alignas(16) float c[4];
    _mm_store_ps(c, coords);
    int r = std::min((int)c[0], n - 2), g = std::min((int)c[1], n - 2), b = std::min((int)c[2], n - 2);
    __m128 x = _mm_set1_ps(c[0] - r), y = _mm_set1_ps(c[1] - g), z = _mm_set1_ps(c[2] - b);
    const int row = n * 4;
    const float *a = lut + 4 * (r + n * (g + n * b));
    const float *d = a + n * row;
    auto lo = mixv(mixv(fetch(a), fetch(a + 4), x), mixv(fetch(a + row), fetch(a + row + 4), x), y);
    auto hi = mixv(mixv(fetch(d), fetch(d + 4), x), mixv(fetch(d + row), fetch(d + row + 4), x), y);
    return _mm_mul_ps(mixv(lo, hi, z), _mm_set1_ps(65535.f));
}
struct Window
{
    const float *lut;
    const unsigned char *mask;
    int w, h;
    float opacity, ux, uy;
    int invert;
};
static inline float coverage(const Window &a, float u, float v)
{
    u -= a.ux;
    v -= a.uy;
    if (u < 0 || v < 0 || u > 1 || v > 1)
        return a.invert ? a.opacity : 0;
    float tx = std::clamp(u * a.w - .5f, 0.f, float(a.w - 1)), ty = std::clamp(v * a.h - .5f, 0.f, float(a.h - 1));
    int x = std::min((int)tx, a.w - 2), y = std::min((int)ty, a.h - 2);
    float ax = tx - x, ay = ty - y;
    auto p = a.mask + y * a.w + x;
    float value = ((p[0] * (1 - ax) + p[1] * ax) * (1 - ay) + (p[a.w] * (1 - ax) + p[a.w + 1] * ax) * ay) * (1.f / 255);
    return a.opacity * (a.invert ? 1.f - value : value);
}
// Compute a signed distance ramp in isotropic coordinates, including concave paths.
extern "C" __declspec(dllexport) void __cdecl JJMask(unsigned char *mask, int w, int h, const float *points, int count,
                                                     float feather, int from, int to)
{
    float ax[256], ay[256], dx[256], dy[256], il[256], slope[256];
    float left = 1e9f, right = -1e9f, top = 1e9f, bottom = -1e9f;
    if (count < 3 || count > 256)
        return;
    for (int i = 0; i < count; i++)
    {
        int k = (i + 1) % count;
        ax[i] = points[2 * i] * w;
        ay[i] = points[2 * i + 1] * h;
        dx[i] = points[2 * k] * w - ax[i];
        dy[i] = points[2 * k + 1] * h - ay[i];
        il[i] = 1.f / std::max(1.e-9f, dx[i] * dx[i] + dy[i] * dy[i]);
        slope[i] = dy[i] == 0 ? 0.f : dx[i] / dy[i];
        left = std::min(left, ax[i]);
        right = std::max(right, ax[i]);
        top = std::min(top, ay[i]);
        bottom = std::max(bottom, ay[i]);
    }
    float radius = std::max(.65f, feather * float(std::min(w, h)));
    int x0 = std::max(0, int(floorf(left - radius))), x1 = std::min(w, int(ceilf(right + radius)));
    for (int j = from; j < to; j++)
    {
        float y = j + .5f;
        if (y < top - radius || y > bottom + radius)
            continue;
        float cross[256];
        int crossings = 0, row[256], rowlen = 0;
        for (int i = 0; i < count; i++)
        {
            float y2 = ay[(i + 1) % count];
            if ((ay[i] > y) != (y2 > y))
                cross[crossings++] = ax[i] + (y - ay[i]) * slope[i];
            if (y >= std::min(ay[i], y2) - radius && y <= std::max(ay[i], y2) + radius)
                row[rowlen++] = i;
        }
        std::sort(cross, cross + crossings);
        int k = 0;
        for (int x = x0; x < x1; x++)
        {
            float px = x + .5f;
            while (k < crossings && cross[k] < px)
                k++;
            float dd = radius * radius;
            for (int l = 0; l < rowlen; l++)
            {
                int i = row[l];
                float rx = px - ax[i], ry = y - ay[i];
                float t = std::clamp((rx * dx[i] + ry * dy[i]) * il[i], 0.f, 1.f);
                float ex = rx - dx[i] * t, ey = ry - dy[i] * t;
                dd = std::min(dd, ex * ex + ey * ey);
            }
            float val = .5f + ((k & 1) ? .5f : -.5f) * (sqrtf(dd) / radius);
            mask[j * w + x] = (unsigned char)std::clamp(int(255 * val * val * (3 - 2 * val) + .5f), 0, 255);
        }
    }
}
extern "C" __declspec(dllexport) void __cdecl JJRows(const u16 *src, int w, int h, u16 *dst, int dw, int dh,
                                                     const float *lut, int n, const double *mat, int y0, int y1,
                                                     int samples, const Window *layers, int layerCount)
{
    const bool unit =
        mat[0] == 1 && mat[1] == 0 && mat[2] == 0 && mat[3] == 0 && mat[4] == 1 && mat[5] == 0 && dw == w && dh == h;
    const __m128 zero = _mm_setzero_ps(), hi = _mm_set1_ps(65535.f);
    for (int j = y0; j < y1; j++)
    {
        double bx = mat[1] * j + mat[2], by = mat[4] * j + mat[5];
        u16 *out = dst + 3 * j * dw;
        for (int i = 0; i < dw; i++, out += 3)
        {
            __m128 color;
            if (unit)
                color = read3(src + 3 * (j * w + i));
            else
            {
                float x = float(bx + i * mat[0]), y = float(by + i * mat[3]);
                if (x < -.5f || y < -.5f || x >= w - .5f || y >= h - .5f)
                {
                    out[0] = out[1] = out[2] = 0;
                    continue;
                }
                if (samples == 1)
                    color = bilerp(src, w, h, x, y);
                else
                {
                    color = zero;
                    float dx = float(mat[0] * .25), dy = float(mat[3] * .25), ex = float(mat[1] * .25),
                          ey = float(mat[4] * .25);
                    color = _mm_add_ps(color, bilerp(src, w, h, x - dx - ex, y - dy - ey));
                    color = _mm_add_ps(color, bilerp(src, w, h, x + dx - ex, y + dy - ey));
                    color = _mm_add_ps(color, bilerp(src, w, h, x - dx + ex, y - dy + ey));
                    color = _mm_add_ps(color, bilerp(src, w, h, x + dx + ex, y + dy + ey));
                    color = _mm_mul_ps(color, _mm_set1_ps(.25f));
                }
            }
            if (lut)
                color = lut3(lut, n, color);
            if (layerCount)
            {
                float u = (float(bx + i * mat[0]) + .5f) / w, v = (float(by + i * mat[3]) + .5f) / h;
                for (int z = 0; z < layerCount; z++)
                {
                    float f = coverage(layers[z], u, v);
                    if (f > 0)
                        color = mixv(color, lut3(layers[z].lut, n, color), _mm_set1_ps(f));
                }
            }
            alignas(16) int values[4];
            _mm_store_si128((__m128i *)values, _mm_cvtps_epi32(_mm_min_ps(hi, _mm_max_ps(zero, color))));
            out[0] = (u16)values[0];
            out[1] = (u16)values[1];
            out[2] = (u16)values[2];
        }
    }
}
