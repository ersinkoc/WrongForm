# 0032 — Atomik outbox dağıtımı

Durum: Kabul edildi

## Bağlam

İşin kuyrukta görünmesi ile outbox satırının dağıtılmış olarak işaretlenmesi aynı anda gerçekleşmelidir. Birden fazla worker eşzamanlı tarama yapabilir.

## Karar

Dağıtıcı 500'lük satır kilitleri ve `SKIP LOCKED` kullanır. pg-boss toplu yazımının `db` adaptörü mevcut SQL transaction'ını kullanır. Aboneler tenant etkinliğine göre seçilir. LISTEN, saniyelik taramayı öne çeken bir sinyaldir.

## Sonuçlar

Kuyruk hatası batch işaretlerini geri alır. PostgreSQL adaptörü pg-boss'u taşır ve kernel saf kalır.
