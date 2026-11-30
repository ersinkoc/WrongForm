# 0082 — TOTP yönetim oturumu doğrulaması

Durum: Kabul edildi

## Bağlam

Şifreyle giriş, ikinci faktör gereken kullanıcıya kısıtlı bir oturum verir. Platform yöneticisi ilk TOTP kaydını bu oturumla başlatabilmelidir.

## Karar

Onaylı `auth-totp` eklentisi üç işlemi kaydeder: kayıt başlatma, kayıt doğrulama ve giriş doğrulama. Her işlem oturum cookie'si ve oturuma bağlı CSRF değeri ister. Kurulum sırrı 10 dakika ve onu başlatan oturum için geçerlidir. Etkin faktör yeniden kurulum yoluyla değiştirilemez.

TOTP 20 bayt sır, SHA-1, altı hane ve 30 saniyelik ±1 pencere kullanır. `auth_identities.data` sır için kullanıcıya bağlı sürümlü şifreli zarf, kullanılabilir kurtarma kodu hash'leri ve son kabul edilen zaman adımını tutar. İlk doğrulama 10 rastgele kurtarma kodunu bir kez gösterir.

## Sonuçlar

Faktör güncellemesi ve oturum token'ı rotasyonu aynı transaction'da sonuçlanır. Aynı kullanıcı için işlemler seri ilerler. Eşzamanlı oturum oluşturma hesabın kilidini bekler ve güncel MFA durumunu okur. TOTP adımı veya kurtarma kodu bir kez kabul edilir. Yeni faktör etkinleştirildiğinde diğer oturumlar iptal edilir. Doğrulama kotası 15 dakikada oturum başına 10 ve istemci IP'si başına 50 denemedir.

[RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html)
