# ADR 0741 — Akış komutlarını kalıcı işe dönüştür

Durum: Kabul edildi

## Bağlam

İşçi kuyruğu yazımı tekrar edebilir ve zamanlayıcı çalışma anından önce teslim edilmemelidir.

## Karar

İlerletme, adım ve zamanlayıcı komutları işlemli outbox’tan PostgreSQL iş kuyruğuna aktarılır. İş kimliği kuruluş, çalıştırma ve olay kimliğine bağlıdır. Zamanlayıcı `startAfter` ile planlanır. Girdi saklandığında ilerletme komutu aynı işlemde yazılır.

## Sonuçlar

Kuyrukta yalnız kimlik ve zaman bilgileri bulunur. İşçi durdurma, aktif işleri iptal sinyaliyle sonlandırır; sonraki iş saklı girdiden devam eder.
