# ADR 0435 — Tenant kapsamlı export iş kaydı

Durum: Kabul edildi

## Bağlam

Akışlı çıktı, eklentinin dosya yazımından ve HTTP isteğinin ömründen bağımsız izlenir. Bir tekrar aynı yayın kapsamını ve yetkili başlatan kimliği taşımalıdır.

## Karar

`core.exports` form ve yayın sürümünü birleşik tenant anahtarıyla bağlar. Biçim, sorgu, locale, başlatan kimlik ve üst yanıt numarası saklanır. İş `queued`, `running`, `ready` veya `failed` durumuna sahiptir. Çalışan iş bir deneme kimliği taşır. İlerleme işlenen kaynak yanıt sayısından okunur. Başarı, özel dosya kimliği, satır sayısı ve tamamlanma zamanı ile kaydedilir. Hata, kısa bir kod ve tamamlanma zamanı taşır.

RLS tenant sınırını uygular ve tenant uygulama rolü okur, ekler ve yalnız durum ile çıktı kolonlarını günceller. Dosya bağlantısı aynı tenant içinde kalır. Çıktı yaşam döngüsü kendi işine bağlıdır.

## Sonuçlar

İş tekrarları aynı kayıt üzerinden izlenebilir. Seçim, yetki ve depolama davranışı kayıt yapısı üzerinde ayrı ayrı doğrulanır.
