# ADR 0907 — Saklama kilidini yetkili kuruluş oturumuyla yönet

Durum: Kabul edildi

## Bağlam

Saklama kilidini açma ve bırakma işlemleri yönetici, hedef ve zaman açısından izlenebilmelidir.

## Karar

GDPR yönetim oturumu kuruluş kilitlerini sayfalar, aynı kuruluşun formuna veya gönderisine gerekçeyle kilit açar ve güncel ETag ile bırakır. Özet, denetim ve tekrar kaydı gerekçeyi taşımaz. Gerekçe yetkili kayıt ayrıntısında görünür.

## Sonuçlar

Bırakma geçmişi korunur. Açık kilit yalnız ilgili kaynaklara etki eder.
