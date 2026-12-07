# ADR 0745 — Kurulumda iç akışları çalıştır

Durum: Kabul edildi

## Bağlam

Yayımlanmış akışların bir bölümü yalnız çekirdek denetim veya yanıt üstverisi yeteneklerini gerektirir. Diğer adımlar ayrı sunucu adaptörleri gerektirir.

## Karar

Kurulum işçisi, bağlı adım tipleriyle kurulan akışları çalıştırır. Koşul, zamanlayıcı, paralel ayrım, birleşme ve yanıt durum veya etiket güncellemeleri ilk kapsamdadır. İşçi kaynak yanıt dışında yazamaz. Elle başlatma uygun bir yayın ve çalışma alanında yanıt okuma ve akış yönetme izinleri ister. Aynı işlem anahtarı aynı çalıştırmayı verir.

Akıştan doğan durum değişikliği denetim kaydını ve olayını üretir. Olayın iş komutuna bağlı nedensellik kimliği, aynı iş zincirinde daha önce çalışan bir akışın durum değişikliğinden tekrar başlamasını önler.

## Sonuçlar

Yayımlanmış tanımlar korunur. Henüz bağlanmamış adımlar için elle başlatma hata döndürür ve otomatik başlatma bekler.
