# ADR 0429 — Akışlı ZIP arşivi ve ek dosyalar

Durum: Kabul edildi

## Bağlam

XLSX ve ekli CSV çıktıları, geri sarılamayan özel depolama akışında ZIP kullanır. Eklerin toplam boyutu 32 bit konum sınırını aşabilir.

## Karar

Yazıcı ZIP64 konum ve boyutlarını kullanır. Dosya akarken CRC-32 ve boyut hesaplanır. Deflate verisi `ctx.exports.deflateRaw` üzerinden çekirdeğin `createDeflateRaw` akışında üretilir. Node web sıkıştırma akışı, hedef ilk veriyi almadan girdiyi tüketebildiği için yerel Node akışları talebi kaynağa iletir. Yerel başlığı veri ve veri tanımlayıcısı izler. Merkez dizin için dosya başına yalnız üstveri tutulur.

CSV arşivinde ana tablo `responses.csv` adını alır. Ekler sıra numarası ve güvenli dosya adıyla `attachments/` altında yazılır. Arşiv adları UTF-8 olarak tutulur. Hata, yazma akışını ve etkin okuma işlemini sonlandırır.

## Sonuçlar

Tek bir arşiv çıktısı tabloyu ve yetkili dosyaları taşır. Belleğe alınan veri, akış çerçeveleri ve merkez dizin üstverisidir. Arşiv standart ZIP araçlarıyla okunur.

[ZIP APPNOTE](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT), [Node Zlib](https://nodejs.org/api/zlib.html#zlibcreatedeflaterawoptions)
