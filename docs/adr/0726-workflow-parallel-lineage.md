# ADR 0726 — Paralel akış dallarının kökeni

Durum: Kabul edildi

## Bağlam

Bir akışta aynı adım, farklı paralel gruplardan veya iç içe dallardan eşzamanlı çalışabilir.

## Karar

Her ayrımın kimliği onu başlatan token’dan, dal kimliği dalın başlangıç adımından türetilir. İç ayrım ebeveyn dalını saklar. Birleşme yalnız kendi ayrımına ait dalları sayar. Tümü kipinde yalnız aynı birleşme adımına ulaşan dallar sayılır.

## Sonuçlar

İlki kipinde yalnız ilgili ayrım ve alt ayrımların açık görevleri iptal edilir. Birleşmeden sonra tek token ebeveyn dalına döner. Açık paralel dalın doğrudan bitişe gitmesi açık hata üretir.
