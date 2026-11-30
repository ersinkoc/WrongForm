# 0084 — Kuyruklu tek kullanımlık giriş bağlantısı

Durum: Kabul edildi

## Bağlam

Magic link uç noktası hesap varlığını açığa çıkarmadan e-posta teslimini başlatır. E-posta istemcileri bağlantıları kullanıcıdan önce GET ile açabilir.

## Karar

Onaylı `auth-magic-link` sağlayıcısı, doğrulanmış biçimdeki her e-posta isteğini aynı Postgres işine çevirir. Worker etkin hesabı araştırır, 32 bayt token üretir, yalnız SHA-256 özetini saklar ve ham bağlantıyı bildirim cephesine verir. Token 15 dakika geçerlidir.

GET onay formunu gösterir. POST, form kanıtını güvenli aynı-origin cookie ve link özetiyle karşılaştırır. Token tüketimi ve oturum açma tek transaction'da gerçekleşir. MFA gereken hesap kısıtlı oturum ve yönetim girişine challenge kimliği alır.

## Sonuçlar

E-posta önizlemesi token tüketmez. Kuyruk ve veritabanı ham giriş token'ını saklamaz. Yeni oturuma mevcut cookie ve MFA politikası uygulanır.
