# 0146 — Yönetimde form kütüphanesi

Durum: Kabul edildi

## Bağlam

Form kayıt API'si hazır. Editörlerin günlük başlangıç noktası mevcut form kayıtlarını çalışma alanında bulmak ve durumlarını görmek.

## Karar

- Form kütüphanesi tenant veya en az bir çalışma alanı kapsamındaki `forms:read` ile açılır. Sunucu erişim kapsamını her liste çağrısında çözer. Genel bakış, bu listeye görünür bir giriş sağlar.
- Liste başlık, slug, durum ve son düzenleme tarihini gösterir. Ad/slug araması ve durum filtresi mevcut cursor API'sini kullanır. Filtre değiştiğinde sayfa sırası baştan kurulur.
- Tablo çizgileri, çok satırlı hücrelerde de satırın kenarı boyunca hizalanır.

## Sonuçlar

Listeleme mevcut Form API'siyle çalıştığından bağımsız teslim edilebilir. Düzenleme, oluşturma ve çalışma alanı ağacı faz planındaki görevlerle bağlanır.
