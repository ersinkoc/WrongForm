# ADR 0860 — Dizin grupları ve kuruluş kapsamlı üyelik

Durum: Kabul edildi

## Bağlam

Dizin gruplarının üyeleri, yalnız aynı kuruluşun SCIM kullanıcı kaynakları olmalıdır.

## Karar

Grubu kuruluş içinde görünen ad ve sağlanmışsa dış kimlikle tekil sakla. Grup ile kullanıcı bağlantısının her iki yabancı anahtarı kuruluşu içerir. Grup ve üyelik kapanış zamanlarını sakla. Yeniden eşitleme aynı kaynak kimliği ve üyelik bağlantısını yeniden kullanır. RLS ve uygulama kapsamı birlikte uygulanır.

## Sonuçlar

Dizin grubu başka kuruluşun üyeliğine bağlanamaz. Ad değişikliği sabit grup kimliğini değiştirmez.
