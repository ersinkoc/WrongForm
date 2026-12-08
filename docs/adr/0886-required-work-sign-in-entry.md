# ADR 0886 — Zorunlu iş hesabı girişine devam

Durum: Kabul edildi

## Bağlam

Genel hesapla açık olan kullanıcı seçtiği kuruluşta doğrulanmış alan SSO kuralına takılabilir. Kuruluş kodunu elle bulması ve genel oturumu kapatması gereksiz bir engeldir.

## Karar

Kuruluş seçimi veya uygulama kabuğundaki kuruluş değişimi SSO hatası alınca kuruluş ve güvenli dönüş hedefiyle iş hesabı giriş bağlantısı sunar. Sağlayıcı seçimi ekranı mevcut hesap oturumu açıkken de açılır. Kullanıcı iş hesabı sağlayıcısını açıkça seçer.

## Sonuçlar

Genel hesap oturumu iş hesabı sayfasını otomatik kapatmaz. Başarılı sağlayıcı girişi kullanıcının başlangıçtaki yönetim hedefine döner.
