# 0126 — TOTP kayıt durumunun okunması

Durum: Kabul edildi

## Bağlam

Hesap güvenliği sayfası etkin faktörü olan kullanıcıya da kurulum eylemini gösteriyordu. API şartnamesi kullanıcıya kendi faktör durumunu okuma ucu sunar.

## Karar

- `GET /api/v1/me/totp`, MFA'sı tamamlanmış geçerli yönetim cookie'siyle `{ enrolled, available }` döndürür.
- `enrolled`, oturumun hesabında MFA politikasının etkin saydığı bir TOTP kaydı olup olmadığını bildirir. Okuma, geçerli ve aktif oturum doğrulamasıyla aynı platform transaction'ındadır.
- `available`, onaylı TOTP sağlayıcısının hazır olmasını bildirir. Sadece hazır sağlayıcısı olan ve etkin faktörü bulunmayan hesap güvenlik ekranından kayıt başlatabilir.

## Sonuçlar

Yanıt önbelleğe alınmaz ve kayıt sırrı, bekleyen kurulum ayrıntıları ya da kurtarma kodu taşımaz. MFA challenge ekranı mevcut kısıtlı oturum akışını kullanır.
