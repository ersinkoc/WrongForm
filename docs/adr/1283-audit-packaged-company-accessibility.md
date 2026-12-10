# ADR 1283 — Paketlenmiş kuruluş akışında erişilebilirliği ölç

Durum: Kabul edildi

## Bağlam

Bileşen ve form motoru kontrolleri erişilebilirliği ayrı ayrı doğrular. Kuruluş girişi, form düzenleyicisi ve yayımlanmış formda çalışan ürün durumlarının birlikte sınanması gerekir.

## Karar

Geçici HTTPS kurulumunda gerçek üye ve yayımlanmış sentetik form kullanılır. Giriş, kuruluş onayı, form listesi, düzenleyici, katılımcı formu ve e-posta doğrulama diyaloğu 1.440 ve 390 pikselde axe ile ölçülür. Katılımcı doğrulama diyaloğu 390 pikselde klavyeyle açılır, klavye odağı içeride kalır ve Escape ile açıcıya döner. JSON raporu imajı, tarayıcıyı, durumları ve ihlalleri kaydeder.

## Sonuçlar

Ölçüm WCAG 2.2 AA kapsamındaki otomatik kuralları ve belirtilen klavye işlemini doğrular. Sürüm için otomatik kuralların kapsamadığı ölçütler ayrı kanıt gerektirir.
