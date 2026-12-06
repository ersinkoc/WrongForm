# ADR 0524 — PDF bloklarının görsel ayarları

Durum: Kabul edildi

## Bağlam

Tasarımcı, mevcut form alanlarını ve medyasını doğrudan bloklara bağlar. Sütun, tablo ve ifade ayarları yayıma hazır bir tanım üretmelidir.

## Karar

Blok denetimleri mevcut SDK şeması ve WFX ayrıştırıcısını kullanır. Alan ve tekrar seçimleri kaydedilmiş formdan gelir. Yerel görseller yalnız aynı çalışma alanının medya uç noktasından listelenir. Genişlik değişikliği kalan boşluğu diğer sütunlara orantılı dağıtır.

## Sonuçlar

Kullanıcı biçimlendirme ve hesaplamayı tasarımcıda kurup gerçek sayfada görebilir. Şablon yapısı ve varlık yetkilendirmesi yayın ve baskı işinde ayrıca denetlenir.
