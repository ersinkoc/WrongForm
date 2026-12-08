# ADR 0928 — Yanıt olaylarının atomik tablo geçişi

Durum: Kabul edildi

## Bağlam

Gölge kopyası doğrulanmış olsa da uygulamanın aynı tablo adı, kuruluş sınırı ve olay kimliğiyle çalışması gerekir. Geçiş sürerken yanıt kaldırma işlemleri her iki fiziksel kopyaya da uygulanmalıdır.

## Karar

Operatör komutu, kopyayı ve doğrulanmış yanıt başvurusunu sınadıktan sonra kısa işlemde kaynak ve gölgeye kilit almaya çalışır. Kopyanın kimlikleri, yansıtma tetikleyicisi ve varsayılan bölümün boşluğu kilit altında yeniden denetlenir. Varsayılan bölüm ayrılır. Bölümlü tablo etkin adı alır. Uygulama yalnız etkin tabloya önceki yetkilerle erişir. Olay kimliği tetikleyicisi etkin tabloda çalışır. Eski tablo özel kalır ve etkin tablodaki ekleme, güncelleme ve kaldırmaları aynı transaction içinde ters yönde alır.

## Sonuçlar

Kilit alınamazsa işlem geri döner ve tekrar çalıştırılabilir. İki kopya veri silme ve geri alma süresince tutarlıdır. Eski kopyanın kalıcı kaldırılması ayrı bir bakım kararıdır.
