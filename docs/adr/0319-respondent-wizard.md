# ADR 0319 — Doldurma adımlarını form motorundan sür

Durum: Kabul edildi

## Bağlam

Doldurma arayüzü ileri ve geri düğmelerini, dallanmayı ve salt okunur özeti aynı motor durumundan göstermelidir. Tarih seçici gibi ortak kontroller doldurma uygulamasında da kendi dilinde açılmalıdır.

## Karar

Form motoru mevcut sayfayı, uygun önceki ve sonraki hedefleri ve geçerli ziyaret sırasını yazma işlemi yapmadan sunar. İleri tıklanınca motor sayfa doğrulamasını uygular. Hatalar duyurulur ve ilk hatalı kontrol odağı alır.

İlerleme görünür sayfaların sırasını izler. Özet yalnız geçerli ziyaret sırasında olup hâlâ görünür olan sayfaları salt okunur çizer. Eksik yayın katkısı özete geçişi engeller. Gerçek gönderim P3-T07'de açılır.

Renderer ortak form mesajlarını sağlar. Admin ve doldurma uygulamaları aynı temel mesajları kullanır. Doldurma uygulamasında doğrulanmış yayın mesajları seçilen dile göre önceliklidir.

## Sonuçlar

Dallanmalar ve doğrulama sunucu ile ortak motoru kullanır. İki uygulama ortak kontrol çevirilerini paylaşır.
