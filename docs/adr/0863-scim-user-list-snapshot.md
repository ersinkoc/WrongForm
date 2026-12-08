# ADR 0863 — SCIM kullanıcı sayfası ve toplam kapsamı

Durum: Kabul edildi

## Bağlam

Dizin istemcisi eşitlemede bir tabanlı sıra, toplam kayıt sayısı ve isteğe bağlı kullanıcı adı filtresi kullanır.

## Karar

Kuruluş satırının paylaşımlı kilidinde filtreli toplamı ve kullanıcı sayfasını aynı işlemde oku. Kapanmış dizin kaydını çıkar. Etkinliği kuruluş üyeliğinden ve geçerli rolden hesapla. Sıra kaynak kimliğine göre tutarlıdır. İstenen boyut sıfırsa yalnız toplamı hesapla.

## Sonuçlar

Kullanıcı sayısı kuruluş ve filtre kapsamını korur. Sonraki sayfa yoksa toplam yine döner.
