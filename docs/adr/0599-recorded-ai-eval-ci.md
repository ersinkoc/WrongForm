# ADR 0599 — Kayıtlı AI değerlendirmesi CI kapısı

Durum: Kabul edildi

## Bağlam

Builder değerlendirme komutu kayıtlı vakalarla tekrarlanabilir sonuçlar yazıyor. Değişen doğrulama sonuçları genel CI sonucunda görünmeli.

## Karar

CI, sunucu paketi hazırlandıktan sonra kayıtlı komutu en çok iki dakika çalıştırır. JSON ve Markdown raporları aynı artefakta yüklenir. Kayıtlı vakaların puan, sıra ve sonuçları test edilir. Genel doğrulama işi bu adımın sonucunu da bekler.

## Sonuçlar

CI değerlendirme adımı model sağlayıcısı anahtarlarına ihtiyaç duymaz. Yetkili bir kullanıcı referans denemesini ayrı komuttan başlatabilir. Kayıtlı puanlar referans model eşiğinin yerine geçmez.
