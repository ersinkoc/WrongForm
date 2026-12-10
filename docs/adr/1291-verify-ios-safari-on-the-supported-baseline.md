# ADR 1291 — iOS 16 Safari tabanını doğrula

Durum: Kabul edildi

## Bağlam

iOS Safari 16.0, desteklenen en eski katılımcı tarayıcısıdır. Masaüstü WebKit ve masaüstü Safari koşuları mobil tarayıcı sürümünü doğrulamaz.

## Karar

GitHub'ın macOS 15 ARM64 koşucusunda Xcode 16.4 ve Apple'ın iOS 16.0 simülatörünü kullan. Çalışma ortamının kurulumu CI'da ayrı bir adımda doğrulanır. Geçici bir iPhone 14 açıldıktan sonra Safari uygulaması başlatılır ve SafariDriver oturumu bu simülatöre bağlanır. Kullanıcı aracısından iPhone ve iOS 16.0 doğrulanır.

Masaüstü Safari ile örnek form yayımlanır. Katılımcı akışı iOS Safari'de çalışır. Sentetik PDF, testte dosya bırakma olayıyla gerçek yükleme alanına verilir. Form gönderildikten sonra PostgreSQL'deki yanıt doğrulanır ve simülatör kaldırılır.

## Sonuçlar

Rapor tarayıcı ve iOS sürümlerini, görüntü alanı genişliğini, PDF giriş yöntemini ve saklanan yanıtı içerir.
