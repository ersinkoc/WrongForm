# ADR 0676 — Toplama değerlendirmesini kesintiden sonra sürdür

Durum: Kabul edildi

## Bağlam

Altmış sentetik yanıt sorusu için plan ve açıklama çağrıları uzun sürer. Süreç kesilince tamamlanmış ölçümlerin tekrar yapılması gerekir.

## Karar

Yerel `data.ask` koşusu tamamlanan HTTP isteğinin eşleşmesini, gizlilik işareti sonucunu, durum kodunu ve sağlayıcı çağrısı sayısını atomik olarak kaydeder. `--resume` aynı model, takvim girdisi, veri seti ve istem kaynaklarında önceki vakaları aynı sırada yükler. HTTP hatası ve gizlilik işareti dahil her tamamlanmış vakanın sonucu korunur.

## Sonuçlar

Ara kayıt modelden gelen tablo, soru veya açıklama metnini içermez. Son raporda koruma ve doğruluk eşikleri aynı vaka kümesiyle hesaplanır.
