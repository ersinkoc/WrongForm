# ADR 0818 — Kuruluş OIDC sağlayıcısı yapılandırması

Durum: Kabul edildi

## Bağlam

Her kuruluş kendi OIDC sağlayıcılarını ve doğrulanan kimliklerin yerel rol eşlemesini yönetir.

## Karar

Sağlayıcının adı, HTTPS issuer, istemci kimliği, kapsamları, izin verilen hedef kökenleri, rol eşlemesi ve revizyonu kuruluş kapsamında saklanır. İstemci sırrı `core.secrets` içindeki şifreli kayda aynı işlemde yazılır. API özetleri sırrı taşımaz.

Yönetim, `tenant:manage` izni olan tarayıcı oturumu ister. Yerel roller ve çalışma alanları aynı kuruluşta doğrulanır. Güncellemelerde `If-Match` kullanılır. Sağlayıcı kaydı ve değişikliği değer içermeyen denetim izi taşır.

## Sonuçlar

Sağlayıcı yapılandırması ağ bağlantısı kurmadan hazırlanabilir. Etkin olmayan kayıt, değerleri ve geçmişi korur.
