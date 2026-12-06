# ADR 0542 — İkili PDF yerleşimini sunucu eklentisi olarak kaydet

Durum: Kabul edildi

## Bağlam

Mevcut PDF üzerine yazan motor, standart kurulumdan ve belge hizmetinden eklenti olarak çağrılabilmeli.

## Karar

Sunucu SDK'sı `pdfOverlays` katkısıyla kaynak inceleme, doğrulanmış şablon ve varlık planı, ikili PDF üretimini tanımlar. Eklenti PDF baytlarını ve basılabilir bağlamı çağırandan alır. Kernel kayıt durumunu, sınırlandırılmış kaynak üstverisini ve planı denetler. Birinci parti sağlayıcı izin istemeden standart dağıtıma girer.

## Sonuçlar

Belge servisinin PDF ayrıştırıcısına bağımlılığı oluşmaz. Sunucu aynı kuruluşun doğrulanmış yerel kaynaklarını sağlayabilir. Kayıt ve yetki iptali sonraki işlemlere uygulanır.
