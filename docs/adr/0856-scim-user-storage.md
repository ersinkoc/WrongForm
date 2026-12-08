# ADR 0856 — Dizin kullanıcı kaydını kuruluş üyeliğine bağla

Durum: Kabul edildi

## Bağlam

Dizin istemcisine gösterilen kullanıcı kimliği, WrongForm hesabının genel kimliğinden ve başka kuruluşlardaki üyeliklerinden bağımsızdır.

## Karar

SCIM kullanıcı kaydını kuruluş ve kullanıcıdan oluşan üyelik anahtarına bağla. Kullanıcı adı, sağlanmışsa dış kimlik ve bağlı üyelik kuruluş içinde tekil olur. Kullanıcı etkinliği üyelikten okunur. Dizin kaydı kapatılırsa kimlik bağlantısı ve kapanış zamanı saklanır.

## Sonuçlar

Dizin işlemleri doğrulanmış kuruluş üyeliğini hedefleyebilir. Kuruluş dışındaki üyeliğe bağlanma ve ham tablodan kuruluş dışı okuma veritabanı tarafından engellenir.
