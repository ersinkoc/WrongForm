# ADR 0884 — Doğrulanmış kuruluş alanında SSO

Durum: Kabul edildi

## Bağlam

Kuruluş politikası doğrulanmış e-posta alanındaki üyeleri iş hesabıyla girişe yönlendirebilir. Aynı kullanıcı başka kuruluşlara da üye olabilir.

## Karar

Kural seçilen kuruluş ve üyenin güncel doğrulanmış e-posta alanı kapsamında uygulanır. Kuruluş seçimi, kimlikli HTTP ve gerçek zaman işlemleri aynı denetimi kullanır. Kuruluş sağlayıcı oturumu mevcut sağlayıcı kapsam kontrollerinden geçer.

## Sonuçlar

Genel hesap ve diğer kuruluş üyelikleri kullanılabilir. Kural açıldığında daha önce başlatılmış yerel oturumun o kuruluş kapsamındaki işlemleri durur.
