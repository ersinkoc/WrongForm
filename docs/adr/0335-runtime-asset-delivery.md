# ADR 0335 — Üretim formunun tarayıcı dosyalarını erken ve sıkıştırılmış gönder

Durum: Kabul edildi

## Bağlam

50 alanlı üretim formunun ilk Lighthouse ölçümünde ortanca LCP yaklaşık 12,9 saniyeydi. Tarayıcı ana uygulamadan sonra ortak ve eklenti JavaScript dosyalarını sıkıştırılmamış olarak alıyordu.

## Karar

Doğrulanmış statik JavaScript ve CSS dosyaları, istemci kabul ettiğinde Brotli veya gzip temsiliyle sunulur. Kimlik temsili desteklenir. `Vary: Accept-Encoding` ve temsil bazlı ETag önbellekte doğru baytları korur. SRI açılmış özgün JavaScript içeriğini doğrulamaya devam eder.

Doldurma belgesi, geçerli import map'ten açılış için gerekli ortak girişleri ve sabitlenmiş runtime eklenti girişlerini `modulepreload` ile bildirir. İstek ve oturum yanıtları ayrı kalır.

## Sonuçlar

Açılış JavaScript dosyaları daha az baytla ve daha erken taşınır. Tarayıcı doğrulaması ve yayın sürümü seçimi sürer.
