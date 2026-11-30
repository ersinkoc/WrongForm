# 0047 — SDK sunucu servis tipleri

Durum: Kabul edildi

## Bağlam

Sunucu eklentileri standart HTTP nesneleri ve tenant kapsamı kullanır. Auth sağlayıcısı da doğrulanmış gövdeyle rota kaydedebilir.

## Karar

HTTP ve auth kayıtları ortak bir tipli rota sözleşmesi kullanır. SDK, log, ağ, tenant ve SQL erişimini ayrı cephelerle tanımlar. Çalışma zamanı her cepheyi ilgili manifest ve faz koşulları altında açar.

## Sonuçlar

Gövde şeması handler tipini belirler. Eklenti yazarlarının kernel iç tiplerini içe aktarmasına gerek kalmaz.
