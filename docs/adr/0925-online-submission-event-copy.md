# ADR 0925 — Yanıt olaylarını bölümlenmiş gölge tabloya çevrimiçi taşı

Durum: Kabul edildi

## Bağlam

Yanıt olayları yazılmaya devam ederken aylık bölümlü fiziksel tablo hazırlanmalıdır. Etkin tablonun okuma ve yazma sözleşmesi kopyalama süresince devam eder.

## Karar

Kurulum komutu özel bir gölge tablo ve işlemsel ilerleme kaydı hazırlar. Mevcut aylar ve yakın gelecek için UTC bölümleri açılır. Hazırlıkta yeni bir zaman aralığına denk gelen yazım geçici varsayılan bölüme aktarılır. Etkin tablodaki ekleme, güncelleme ve kaldırma gölgeye aynı işlemde yansır. Arka arkaya yapılan sınırlı kopyalama grupları mevcut satırları kısa kilit altında işler. İlerleme konumu ancak kopya tamamlandığında veritabanına kaydedilir.

## Sonuçlar

Gölge tablo uygulama rolüne doğrudan açılmaz. Kopyalama sırasında etkin tablonun yabancı anahtarı ve kimlik dizini kaynak yazımları denetler. Geçici varsayılan bölümde satır varken tablo geçişi yapılamaz. Bu adım etkin tablonun adını veya okuma yolunu değiştirmez.
