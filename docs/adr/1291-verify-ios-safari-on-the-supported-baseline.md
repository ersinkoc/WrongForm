# ADR 1291 — iOS 16 Safari tabanını doğrula

Durum: Kabul edildi

## Bağlam

iOS Safari 16.0, desteklenen en eski katılımcı tarayıcısıdır. Masaüstü WebKit ve masaüstü Safari koşuları mobil tarayıcı sürümünü doğrulamaz.

## Karar

GitHub'ın macOS 15 Intel koşucusunda Xcode 16.4 ve Apple'ın iOS 16.0 simülatörünü kullan. SafariDriver 27.2 iki ARM64 koşusunda mobil oturum açılırken zaman aşımına uğradı. Intel koşucusunda daha önce doğrulanan SafariDriver 26.6 ve SHA-256 doğrulanmış yerel araçları kullan.

Çalışma ortamının kurulumu CI'da ayrı bir adımda doğrulanır. Geçici bir iPhone 14 açıldıktan sonra Safari uygulaması başlatılır ve SafariDriver oturumu bu simülatöre bağlanır. Kullanıcı aracısından iPhone ve iOS 16.0 doğrulanır.

Örnek form, mevcut Chromium kuruluş girişi ve düzenleyici provası üzerinden yayımlanır. SafariDriver, yalnız iOS Safari'deki katılımcı oturumunu açar. Sentetik PDF, testte dosya bırakma olayıyla gerçek yükleme alanına verilir. Form gönderildikten sonra PostgreSQL'deki yanıt doğrulanır ve simülatör kaldırılır.

## Sonuçlar

Rapor tarayıcı ve iOS sürümlerini, görüntü alanı genişliğini, PDF giriş yöntemini ve saklanan yanıtı içerir.
