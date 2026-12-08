# ADR 0963 — Yanıt sorguları için güncel replika anlık görüntüsü

Durum: Kabul edildi

## Bağlam

Bir replika erişilebilir ve düşük gecikmeli olsa bile yeni tamamlanmış bir gizleme veya anonimleştirme kararını henüz uygulamamış olabilir. Yanıt sorgularının sonuçları bu değişiklikleri korumalıdır.

## Karar

Yanıt listesi, toplu AI sorgusu ve dışa aktarma birincildeki geçerli yetkileri korur ve birincilin WAL ekleme konumunu örnekler. PostgreSQL 19 replikasında `WAIT FOR LSN` bu konumu en fazla 50 ms bekler. Bu bekleme salt okunur işlemin ilk anlık görüntüsünden önce tamamlanır. Rol ve küme denetimi sürer. Hazır olmayan replikanın sorgusu çalışmaz ve okuma birincilde yapılır.

## Sonuçlar

Yanıt ayrıntısı birincili kullanır. Yanıt verisi içeren yeni analitik sorgular aynı koşulu kullanır. Kaynağın yazma ve erişim davranışı değişmez.
