# ADR 0455 — Yanıt düzenleyicisinin dinamik seçenekleri

Durum: Kabul edildi

## Bağlam

Yanıt düzenleyicisi, özgün yayındaki veri seti ve eklenti seçeneklerine ihtiyaç duyar. Özgün katılımcı oturumunun süresi dolmuş olabilir.

## Karar

Yönetim istemcisi alan yolunu, arama metnini ve güncel düzenleme değerlerini gönderir. Sunucu aynı çalışma alanında yanıt okuma ve düzenleme izinlerini ve yanıt revizyonunu doğrular. Yayımdaki etkin alanın veri bağını, kilitli değerleri ve eklenti sürümlerini kullanır. Veri seti araması seçili geçerli seçenekleri de döndürür. Eklenti parametreleri yayımdaki ifadelerle hesaplanır. Sonuçta yalnız seçenek anahtarı ve etiketi bulunur.

Çekmece aramayı kısa bir gecikmeyle başlatır ve önceki isteği iptal eder. Kullanıcı yükleme durumunu ve gerektiğinde tekrar deneme denetimini görür.

## Sonuçlar

Kaydetme aynı yayında ve verinin o andaki sürümünde tekrar doğrulanır. Özgün katılımcı oturumu için yeni kimlik bilgisi gerekmez.
