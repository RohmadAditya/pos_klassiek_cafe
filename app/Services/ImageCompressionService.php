<?php

namespace App\Services;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;

class ImageCompressionService
{
    public const MAX_DIMENSION = 800;
    public const MAX_BYTES = 102400; // 100 KB

    /**
     * Resize image proportionally to <= 800x800 and compress to WebP (fallback JPEG) <= 100 KB.
     *
     * @return array{path: string, size_kb: int}
     */
    public function compressAndStore(UploadedFile $file, string $directory = 'products'): array
    {
        $raw = file_get_contents($file->getRealPath());
        if ($raw === false) {
            throw new RuntimeException('Gagal membaca file gambar yang diunggah.');
        }

        $source = @imagecreatefromstring($raw);
        if (! $source) {
            throw new RuntimeException('Format gambar tidak valid atau rusak.');
        }

        $origWidth = imagesx($source);
        $origHeight = imagesy($source);

        $useWebp = function_exists('imagewebp');
        $ext = $useWebp ? 'webp' : 'jpg';

        $binary = $this->encodeWithinLimit($source, $origWidth, $origHeight, $useWebp);
        imagedestroy($source);

        $filename = Str::uuid()->toString() . '.' . $ext;
        $relativePath = trim($directory, '/') . '/' . $filename;

        Storage::disk('public')->put($relativePath, $binary);

        return [
            'path' => $relativePath,
            'size_kb' => (int) max(1, ceil(strlen($binary) / 1024)),
        ];
    }

    private function encodeWithinLimit(\GdImage $source, int $origW, int $origH, bool $useWebp): string
    {
        $maxDims = [800, 640, 480, 360, 240];
        $qualities = [82, 72, 62, 52, 42, 32, 22, 14];

        $lastBinary = '';
        foreach ($maxDims as $maxDim) {
            $resized = $this->resizeProportionally($source, $origW, $origH, $maxDim);

            foreach ($qualities as $quality) {
                $binary = $this->encodeImage($resized, $useWebp, $quality);
                $lastBinary = $binary;
                if (strlen($binary) <= self::MAX_BYTES) {
                    if ($resized !== $source) {
                        imagedestroy($resized);
                    }
                    return $binary;
                }
            }

            if ($resized !== $source) {
                imagedestroy($resized);
            }
        }

        return $lastBinary;
    }

    private function resizeProportionally(\GdImage $source, int $origW, int $origH, int $maxDim): \GdImage
    {
        if ($origW <= $maxDim && $origH <= $maxDim) {
            $canvas = imagecreatetruecolor($origW, $origH);
            $this->fillBackground($canvas, $origW, $origH);
            imagecopyresampled($canvas, $source, 0, 0, 0, 0, $origW, $origH, $origW, $origH);
            return $canvas;
        }

        $ratio = min($maxDim / max(1, $origW), $maxDim / max(1, $origH));
        $newW = max(1, (int) round($origW * $ratio));
        $newH = max(1, (int) round($origH * $ratio));

        $canvas = imagecreatetruecolor($newW, $newH);
        $this->fillBackground($canvas, $newW, $newH);
        imagecopyresampled($canvas, $source, 0, 0, 0, 0, $newW, $newH, $origW, $origH);

        return $canvas;
    }

    private function fillBackground(\GdImage $canvas, int $w, int $h): void
    {
        imagealphablending($canvas, true);
        $white = imagecolorallocate($canvas, 255, 255, 255);
        imagefilledrectangle($canvas, 0, 0, $w, $h, $white);
    }

    private function encodeImage(\GdImage $image, bool $useWebp, int $quality): string
    {
        ob_start();
        if ($useWebp) {
            imagewebp($image, null, $quality);
        } else {
            imagejpeg($image, null, $quality);
        }
        return (string) ob_get_clean();
    }
}
