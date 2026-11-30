# 0076 — Standart fonksiyonların SDK üzerinden kaydı

Durum: Kabul edildi

## Bağlam

WFX standart fonksiyonları engine'de uygulanır. `core-functions` eklentisi katkılarını sunucu ve runtime ortamlarında public SDK ile kaydeder.

## Karar

SDK, engine'in `standardFunctions` kataloğunu ana girişinden ve istemci girişinden sunar. `core-functions` iki girişte aynı kayıt fonksiyonunu çağırır. Katalogdaki `ExprFunctionDef.name` değerleri WFX çağrı adları olarak korunur.

## Sonuçlar

Yeni standart fonksiyonlar engine kataloğuna eklenir ve eklenti iki ortamda da güncel kataloğu kaydeder. Eklenti dağıtımı mevcut CLI ile üretilir ve doğrulanır.

Node'da özellik tanımlayıcılarını okumak `FormData` gibi web API'lerini başlatabilir. Saflık denetimi bu okuma sırasında eklenen anahtarları başlangıç durumuna alır ve kayıtlı WFX işlevlerini bu durumdan ölçer.
