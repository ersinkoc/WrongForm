# ADR 0361 — Yanıt ve zaman çizelgesi kayıtları

Durum: Kabul edildi

## Bağlam

Yanıtlar yayın sürümüne göre arşivlenir. Form içi sıra ve zaman çizelgesi, eşzamanlı gönderimler ve tenant izolasyonu altında tutarlı kalmalıdır.

## Karar

`core.submissions` yayın sürümüne, varsa bağlantı ve ilk dolduran oturumuna tenant kapsamlı yabancı anahtarla bağlanır. Form sıra numarası benzersiz ve pozitif güvenli tam sayıdır. Sayaç form başına tek satırla artar. Olaylar yanıtla aynı tenant kapsamına bağlanır. Tablo ve sorgular tenant anahtarını kullanır.

Uygulama rolü yanıtı ve olayı ekleyip okuyabilir. Sayaçta yalnız numarayı güncelleyebilir. Tüm üç tablo zorunlu tenant RLS kullanır. Düzenleme anahtarı için yalnız özet ve geçerlilik zamanı tutulur.

## Sonuçlar

Yayımlanmış sürüm, form sıra numarası ve olay geçmişi ilişkisel kısıtlarla doğrulanır. Gönderim hattı bu kayıtları tek işlemde birleştirebilir.
