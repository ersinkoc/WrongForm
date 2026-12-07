# ADR 0674 — Belge ve çeviri referans ölçümlerini sürdür

Durum: Kabul edildi

## Bağlam

Belge çıkarımındaki sayfa hazırlığı ve üç dilde çeviri çağrıları yerel ölçümde tekrarlandığında uzun sürer.

## Karar

Belge çıkarımı tamamlanmış belgenin doğru alan sayısını ve istem sürümünü kaydeder. Çeviri, tamamlanmış grupta her metnin mevcut ölçüm bayraklarını ve grubun sağlayıcı çağrısı sayısını saklar. `--resume` model, veri seti ve ilgili kaynaklar eşleştiğinde bu ölçümleri yeniden kullanır. Sağlayıcı hatasıyla tamamlanamayan işlem tekrar çağrılır.

## Sonuçlar

Çıkarılan değerler ve çeviri metinleri ara kayda yazılmaz. Son rapor her vakayı özgün sırada ve çeviri çağrılarının toplamıyla gösterir.
