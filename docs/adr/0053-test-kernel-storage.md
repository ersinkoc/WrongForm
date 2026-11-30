# 0053 — Test kernel depolama seçenekleri

Durum: Kabul edildi

## Bağlam

Test kiti gerçek eklenti yaşam döngüsünü hızlı testlerde ve PostgreSQL entegrasyonunda çalıştırır. Faz 1 test kiti belirtimi havuz sahipliğini ve bellek kapsamını açık bırakıyordu.

## Karar

Fixture'ları gerçek `PluginHost` ile başlat. Bellek modunda tenant config ve KV için süreç içi saklama kullan. PostgreSQL modunda testin verdiği havuzları ve kurulum bağlantısını kullan. Eklenti migration'larını gerçek koşucu uygular ve bağlantıları çağıran test kapatır.

## Sonuçlar

Bellek testleri deterministik KV süreleri ve tenant kapsamı kullanır. Kalıcı event ve SQL davranışı PostgreSQL fixture'larında doğrulanabilir. Aynı izin kontrolleri iki modda da geçerlidir.
