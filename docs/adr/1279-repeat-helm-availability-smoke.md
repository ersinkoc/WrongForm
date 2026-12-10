# ADR 1279 — Helm yükseltmesinde hizmet sürekliliğini yeniden ölç

Durum: Kabul edildi

## Bağlam

P7-T14, Kind üzerinde iki ardışık imaj arasında kesintisiz yükseltme ister. Eski ölçümler farklı imaj çiftleriyle yapılmıştır.

## Karar

Prova, seçilen yerel Kind kümesinde yeni bir namespace ve geçici PostgreSQL kurar. Üretim chart'ı önce önceki imajı kurar ve sonra aday imajı dağıtır. Küme içinden Service üzerinden hazırlık ve giriş belgesi sürekli okunur. Ölçüm, eski podlar kapanana kadar sürer. JSON raporu imaj kimliklerini, istek ve hata sayılarını kaydeder. Aday API ve worker hazır olmalı ve her iki uç yükseltme boyunca hatasız yanıt vermelidir.

## Sonuçlar

Deneme mevcut sürümlerden ve veritabanlarından izole edilmiştir. Sürüm adayı değerlendirilirken operatör gerçek önceki sürüm ile adayı girdi olarak sağlar.
