# ADR 0887 — Kuruluş SSO ayarı yazımı

Durum: Kabul edildi

## Bağlam

Doğrulanmış e-posta alanında iş hesabı zorunluluğu yönetim oturumuna uygulanıyor. Kuralın etkinleşmesi sırasında geçerli giriş yolu bulunmalı.

## Karar

Kuruluş yönetim oturumu güncel ETag ile SSO kuralını değiştirir. Etkinleştirme en az bir doğrulanmış alan ve hazır, etkin, kullanılabilir bir sağlayıcı gerektirir. Kurala girecek yerel oturum önce aynı kuruluşun sağlayıcısıyla giriş yapar. Geri kalan kuruluş güvenlik politikası korunur.

## Sonuçlar

Yönetici ayarı birlikte çalışan sağlayıcı ve alanla kaydeder. Kurala giren mevcut genel hesap yönetim erişimini kazanmadan önce sağlayıcıyla oturum açar.
