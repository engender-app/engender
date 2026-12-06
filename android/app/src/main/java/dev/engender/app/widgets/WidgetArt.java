package dev.engender.app.widgets;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;

import androidx.core.graphics.PathParser;

/**
 * What the widget draws, as bitmaps: RemoteViews can show an image but cannot run the page's
 * SVG, and launchers ignore a TextView's font resource. A face is MoodFace.svelte's, from the
 * same moodFace.ts table the page sent; the sun is Today's FlagSun, one ring per stripe
 * centred on the field's top right corner; text is set in the app's own faces.
 */
final class WidgetArt {

    private WidgetArt() {}

    /** moodFace.ts draws on a 24-unit grid. */
    private static final float GRID = 24f;
    private static final float BLOCK_STROKE = 1f;
    private static final float FEATURE_STROKE = 1.9f;

    static Bitmap face(WidgetLook.Faces faces, int step, int fill, int ink, int outline, int px) {
        Bitmap bitmap = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.scale(px / GRID, px / GRID);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        RectF block = new RectF(faces.blockX, faces.blockY, faces.blockX + faces.blockSize, faces.blockY + faces.blockSize);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(fill);
        canvas.drawRoundRect(block, faces.blockRadius, faces.blockRadius, paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(BLOCK_STROKE);
        paint.setColor(outline);
        canvas.drawRoundRect(block, faces.blockRadius, faces.blockRadius, paint);

        paint.setColor(ink);
        String lids = faces.lids[step - 1];
        if (lids == null) {
            paint.setStyle(Paint.Style.FILL);
            for (int i = 0; i < faces.eyeX.length; i++) {
                canvas.drawCircle(faces.eyeX[i], faces.eyeY[i], faces.eyeRadius, paint);
            }
        }
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(FEATURE_STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        if (lids != null) canvas.drawPath(PathParser.createPathFromPathData(lids), paint);
        canvas.drawPath(PathParser.createPathFromPathData(faces.mouths[step - 1]), paint);
        return bitmap;
    }

    /** One line of text, its baseline on the bitmap's foot less the face's descent. A
        {@code height} of 0 takes the line's own height. */
    static Bitmap text(String text, Typeface typeface, float size, float letterSpacing, int color, int height) {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        paint.setTypeface(typeface);
        paint.setTextSize(size);
        paint.setLetterSpacing(letterSpacing);
        paint.setColor(color);
        Paint.FontMetrics metrics = paint.getFontMetrics();
        int width = Math.max(1, (int) Math.ceil(paint.measureText(text)) + 2);
        int h = height > 0 ? height : (int) Math.ceil(metrics.descent - metrics.ascent);
        Bitmap bitmap = Bitmap.createBitmap(width, h, Bitmap.Config.ARGB_8888);
        new Canvas(bitmap).drawText(text, 1, h - metrics.descent, paint);
        return bitmap;
    }

    /**
     * The quarter of the sun that falls inside the band: {@code radius} wide and the band's
     * height tall, its right edge on the widget's. Clipped to the corners the band has there,
     * the widget's own at the top and the band's at the bottom, because a launcher before
     * Android 12 does not round a widget for it.
     */
    static Bitmap sun(int[] colors, float[] radii, int radius, int height, float topCorner, float bottomCorner, float line) {
        Bitmap bitmap = Bitmap.createBitmap(radius, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Path clip = new Path();
        clip.addRoundRect(new RectF(-radius, 0, radius, height),
            new float[] { 0, 0, topCorner, topCorner, bottomCorner, bottomCorner, 0, 0 }, Path.Direction.CW);
        canvas.clipPath(clip);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        for (int i = 0; i < colors.length; i++) {
            float r = radii[i] * radius;
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(colors[i]);
            canvas.drawCircle(radius, 0, r, paint);
            // FlagSun's border: black, inside the ring's own diameter.
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(line);
            paint.setColor(Color.BLACK);
            canvas.drawCircle(radius, 0, r - line / 2, paint);
        }
        return bitmap;
    }
}
