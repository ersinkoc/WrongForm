# ADR 0430 — Okuyucu uyumlu ZIP merkez dizini

Durum: Kabul edildi

## Bağlam

LibreOffice 7.4, bütün merkez dizin alanları ZIP64 işaretçisi taşıyan küçük bir OOXML paketi açamadı. Aynı paket, standart boyut ve konum alanlarıyla Unicode metni ve sayıyı doğru okuttu.

## Karar

Akışın başında dosya boyutu bilinmediği için yerel dosya kaydı ZIP64 veri tanımlayıcısı kullanır. Merkez dizin, 32 bite sığan boyut ve konumları doğrudan yazar. Sınırı karşılayan alanların gerçek değerleri ZIP64 ekine taşınır. Arşiv bitişi, sayı veya konum sınırı karşılanınca ZIP64 kayıtlarını ekler.

## Sonuçlar

Aynı yazıcı küçük çalışma kitaplarını LibreOffice ile uyumlu biçimde paketler. Büyük arşivlerin dosya sayısı ve konumları gereken genişlikte saklanır.

[ZIP APPNOTE](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT), [ECMA-376](https://ecma-international.org/publications-and-standards/standards/ecma-376/)
