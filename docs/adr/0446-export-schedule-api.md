# ADR 0446 — Dışa aktarma programı ayarları

Durum: Kabul edildi

## Bağlam

Gelen kutusu program kaydını düzenlerken geçerli alıcıları ve bir sonraki çalışma zamanını göstermelidir. Worker ile düzenleme aynı program satırını değiştirebilir.

## Karar

Programın form altındaki koleksiyonu sadece kullanıcı oturumunu kabul eder. İki form izni her istekte okunur. Liste ve tekil kayıt sahibiyle sınırlıdır. Oluşturma idempotency anahtarını kabul eder. PATCH programı kilitler, `If-Match` karşılaştırır ve son çalışma bilgisine dokunmadan ayarları değiştirir.

Uygun alıcı dizini mevcut üye dizininde iki çalışma alanı iznini arar. Alıcı seçimi değiştiğinde aynı koşullar yeniden değerlendirilir. Etkinleştirme alıcı uygunluğu, geçerli yayın, biçim ve sorgu gerektirir. Salt durdurma, biçim veya alıcı daha sonra uygunluğunu kaybetse de çalışır. `nextAt` etkinleştirmede ve çalışma zamanı değiştiğinde pg-boss ile hesaplanır.

## Sonuçlar

Program adı, filtre ve alıcı bilgisi denetim olayına girmez. İşin sonraki çalışması alıcıların yetkilerini yeniden okur. Geç kalan bir düzenleme güncel revizyonu yeniden yükleyebilir.
