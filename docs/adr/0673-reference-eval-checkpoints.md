# ADR 0673 — Kural ve sınıflandırma ölçümlerini kaldığı yerden sürdür

Durum: Kabul edildi

## Bağlam

Yerel modelin 80 kural ve 200 sınıflandırma vakasını çalıştırması uzun sürer. Süreç kesilirse tamamlanmış model çağrıları yeniden yapılır.

## Karar

Referans koşusu, geçerli bir yanıt üreten her vakanın yalnız puanını, süreyi ve istem sürümünü atomik olarak kaydeder. `--resume` aynı rapor adındaki vakaları model adı, model özeti, veri seti ve istem kaynakları eşleşirse yeniden kullanır. Sağlayıcı hatasıyla kesilen veya eksik vaka tekrar çalışır. Kayıtlı CI koşusu aynı rapor biçimini ve kalıcılık davranışını sürdürür.

## Sonuçlar

Kesintiden sonra tamamlanan vakaların puanı ve sırası korunur. Ara dosyada yanıt metni, çıkarılan kural veya modelden gelen serbest metin yer almaz.
